/* ประมูล + โปรไฟล์สมาชิก
   กติกาทั้งหมดบังคับที่ฐานข้อมูล (sql/auctions.sql) หน้านี้แค่แสดงผลและเรียกฟังก์ชัน:
   create_auction / place_bid / cancel_auction / request_twb_code */
(() => {
'use strict';

const sb = window.sb;
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baht = n => '฿' + Number(n || 0).toLocaleString(window.LD_LOCALE || 'th-TH');
const toast = msg => window.ldToast && window.ldToast(msg);
const me = () => (window.getCurrentProfile && window.getCurrentProfile()) || null;
const safeUrl = u => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
const fmtDate = iso => {
  try { return new Date(iso).toLocaleString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
};

const CATEGORIES = ['ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ'];
const MAX_PHOTOS = 5;
const SELLER_SELECT = 'seller:profiles!auctions_seller_id_fkey(id, username, display_name, avatar_url, page_name, facebook_url, line_id, twb_code)';
const LEADER_SELECT = 'leader:profiles!auctions_leader_id_fkey(id, username, display_name, avatar_url, page_name, facebook_url, line_id)';
/* เลือกเฉพาะคอลัมน์ที่แต่ละหน้าใช้จริง (ประหยัดโควตา Supabase) เพิ่มของใหม่ในการ์ด/แถวแล้วต้องเพิ่มชื่อคอลัมน์ที่นี่ด้วย */
const ROW_COLS = 'id, title, image_url, seller_id, leader_id, current_price, bid_count, buy_now_price, ends_at, cancelled';
const CARD_COLS = `${ROW_COLS}, image_urls, category, description, seller_code, seller:profiles!auctions_seller_id_fkey(username, display_name)`;
const DETAIL_COLS = `${ROW_COLS}, image_urls, category, description, seller_code, start_price, min_increment, max_raise, hard_close, ${SELLER_SELECT}, ${LEADER_SELECT}`;

/* ปิดด่วน: มีคนบิดถึงราคาปิดด่วน = จบทันที (ดูจากราคาด้วย เผื่อนาฬิกาเครื่องผู้ใช้ช้ากว่าเซิร์ฟเวอร์) */
const boughtNow = a => !!a.buy_now_price && a.bid_count > 0 && a.current_price >= a.buy_now_price;
const isEnded = a => a.cancelled || boughtNow(a) || Date.now() >= new Date(a.ends_at).getTime();
const nameOf = p => (p && (p.display_name || p.username)) || 'สมาชิก';
const minBid = a => (a.bid_count === 0 ? a.start_price : a.current_price + a.min_increment);
const raiseOf = a => Math.max(a.max_raise || 100, a.min_increment);
const maxBid = a => Math.min((a.bid_count === 0 ? a.start_price : a.current_price) + raiseOf(a), a.buy_now_price || Infinity);

function leftText(endsAt) {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return 'ปิดแล้ว';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d} วัน ${h} ชม.`;
  const pad = n => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/* นาฬิกานับถอยหลังตัวเดียวสำหรับทุก element ที่มี data-ends */
setInterval(() => {
  document.querySelectorAll('[data-ends]').forEach(el => {
    const t = leftText(el.dataset.ends);
    if (el.textContent !== t) el.textContent = t;
    const soon = new Date(el.dataset.ends).getTime() - Date.now() < 5 * 60 * 1000;
    el.classList.toggle('au-soon', soon && t !== 'ปิดแล้ว');
  });
}, 1000);

const beetleSVG = size => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="14" rx="5" ry="7"/><path d="M12 7V3M9 4l3 3 3-3M7 11H3M7 16H3M17 11h4M17 16h4M12 7v14"/></svg>`;
const photoHTML = (a, size = 46) => a.image_url
  ? `<img src="${esc(a.image_url)}" alt="${esc(a.title)}" loading="lazy">`
  : `<span class="au-ph">${beetleSVG(size)}</span>`;
/* แกลเลอรีหน้ารายละเอียด: โหลดรูปเต็มทีละรูป เฉพาะรูปที่กำลังดู (ประหยัดแบนด์วิดท์) */
const gallery = { id: null, i: 0 };
const photosOf = a => (a.image_urls && a.image_urls.length ? a.image_urls : a.image_url ? [a.image_url] : []);
function galleryHTML(a) {
  const ph = photosOf(a);
  if (!ph.length) return photoHTML(a, 96);
  if (gallery.id !== a.id) { gallery.id = a.id; gallery.i = 0; }
  const i = Math.min(gallery.i, ph.length - 1);
  return `<img src="${esc(ph[i])}" alt="${esc(a.title)} รูปที่ ${i + 1}" id="au-gal-img">
    ${ph.length > 1 ? `
    <button type="button" class="au-gal-nav prev" data-d="-1" aria-label="รูปก่อนหน้า"><i class="ph ph-caret-left"></i></button>
    <button type="button" class="au-gal-nav next" data-d="1" aria-label="รูปถัดไป"><i class="ph ph-caret-right"></i></button>
    <div class="au-gal-dots">${ph.map((_, k) => `<button type="button" class="au-gal-dot${k === i ? ' on' : ''}" data-k="${k}" aria-label="รูปที่ ${k + 1}"></button>`).join('')}</div>
    <span class="au-gal-count">${i + 1}/${ph.length}</span>` : ''}`;
}
function bindGallery(root, a) {
  const box = root.querySelector('.au-detail-photo');
  const ph = photosOf(a);
  if (!box || ph.length < 2) return;
  const show = k => { gallery.i = (k + ph.length) % ph.length; box.innerHTML = galleryHTML(a); bindGallery(root, a); };
  box.querySelectorAll('.au-gal-nav').forEach(b => b.addEventListener('click', () => show(gallery.i + +b.dataset.d)));
  box.querySelectorAll('.au-gal-dot').forEach(b => b.addEventListener('click', () => show(+b.dataset.k)));
  let x0 = null;
  box.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40) show(gallery.i + (dx < 0 ? 1 : -1));
  });
}
const avatarHTML = p => p && p.avatar_url
  ? `<img src="${esc(p.avatar_url)}" alt="">`
  : `<span>${esc(nameOf(p).slice(0, 1).toUpperCase())}</span>`;

function statusBadge(a) {
  if (a.cancelled) return '<span class="au-badge au-badge-off">ยกเลิกแล้ว</span>';
  if (!isEnded(a)) return '<span class="au-badge au-badge-live">● LIVE</span>';
  if (boughtNow(a)) return '<span class="au-badge au-badge-done"><i class="ph-fill ph-lightning"></i>ปิดด่วนแล้ว</span>';
  return a.bid_count > 0 ? '<span class="au-badge au-badge-done">ปิดแล้ว · มีผู้ชนะ</span>' : '<span class="au-badge au-badge-off">ปิดแล้ว · ไม่มีคนบิด</span>';
}

/* ================= รายการประมูล ================= */

/* กลับมาหน้ารวมภายใน 1 นาที ใช้รายการเดิมที่โหลดไว้ ไม่ดึงซ้ำ */
const LIST_TTL = 60 * 1000;
const list = { items: [], filter: 'live', loaded: false, ended: false, at: 0, uid: null };
const listStale = () => !list.loaded || Date.now() - list.at > LIST_TTL || list.uid !== ((me() || {}).id || null);
const expireList = () => { list.at = 0; };
const NOTE_DAYS = 14 * 24 * 3600 * 1000;

/* ดึงเฉพาะรายการที่ยังเปิด + ของตัวเองที่เพิ่งปิด (ใช้ทำแจ้งเตือน) ส่วนที่ปิดแล้วทั้งหมดดึงตอนกดดู "ปิดแล้ว" เท่านั้น */
async function loadAuctions() {
  const p = me();
  const now = new Date().toISOString();
  let q = sb.from('auctions').select(CARD_COLS).eq('cancelled', false);
  q = p
    ? q.or(`ends_at.gt."${now}",and(ends_at.gt."${new Date(Date.now() - NOTE_DAYS).toISOString()}",or(leader_id.eq.${p.id},seller_id.eq.${p.id}))`)
    : q.gt('ends_at', now);
  const [{ data, error }] = await Promise.all([q.order('ends_at', { ascending: false }).limit(300), loadNotes(p)]);
  if (error) throw error;
  Object.assign(list, { items: (data || []).reverse(), loaded: true, ended: false, at: Date.now(), uid: p ? p.id : null });
}
async function loadEnded() {
  const { data, error } = await sb.from('auctions').select(CARD_COLS)
    .eq('cancelled', false).lte('ends_at', new Date().toISOString())
    .order('ends_at', { ascending: false }).limit(300);
  if (error) throw error;
  const have = new Set(list.items.map(a => a.id));
  list.items = [...list.items, ...(data || []).filter(a => !have.has(a.id))];
  list.ended = true;
}
/* หน้ารายละเอียดได้ข้อมูลใหม่กว่า: อัปเดตในหน้ารวมที่เก็บไว้ด้วย ราคาจะได้ตรงกัน */
function syncList(a) {
  if (a.cancelled) { list.items = list.items.filter(x => x.id !== a.id); return; }
  const item = list.items.find(x => x.id === a.id);
  if (item) Object.assign(item, a);
}

/* ================= แจ้งเตือนในเว็บ: ชนะประมูล / ขายได้ / โดนบิดแซง ================= */
/* คำนวณจากรายการที่โหลดมาแล้ว ไม่ต้องมีตารางเพิ่ม · กดปิดแล้วจำไว้ในเครื่อง (ถ้ามีคนบิดแซงรอบใหม่จะเตือนอีก) */
const NOTE_KEY = 'ld-seen-notes';
const notes = { items: [], mine: new Set(), qa: [] };
const seenNotes = () => { try { return JSON.parse(localStorage.getItem(NOTE_KEY) || '[]'); } catch { return []; } };
const markSeen = keys => {
  const all = [...new Set([...seenNotes(), ...keys])].slice(-300);
  try { localStorage.setItem(NOTE_KEY, JSON.stringify(all)); } catch {}
};
async function loadNotes(p) {
  const [{ data: bids }, qa] = p ? await Promise.all([
    sb.from('auction_bids').select('auction_id').eq('bidder_id', p.id).order('created_at', { ascending: false }).limit(300),
    window.ldQA.loadNotes(p.id).catch(() => []),
  ]) : [{ data: [] }, []];
  notes.mine = new Set((bids || []).map(b => b.auction_id));
  notes.qa = qa;
}
function buildNotes() {
  const p = me();
  notes.items = [];
  if (!p) return;
  const mine = notes.mine;
  const recent = Date.now() - NOTE_DAYS;
  const seen = new Set(seenNotes());
  for (const a of list.items) {
    const ended = isEnded(a);
    let n = null;
    if (ended && a.bid_count && a.leader_id === p.id && new Date(a.ends_at) > recent)
      n = { type: 'won', icon: 'ph-trophy', text: `คุณชนะประมูล "${a.title}" ที่ ${baht(a.current_price)} กดเพื่อติดต่อผู้ขาย` };
    else if (ended && a.bid_count && a.seller_id === p.id && new Date(a.ends_at) > recent)
      n = { type: 'sold', icon: 'ph-hand-coins', text: `"${a.title}" ปิดประมูลแล้วที่ ${baht(a.current_price)} กดเพื่อติดต่อผู้ชนะ` };
    else if (!ended && mine.has(a.id) && a.leader_id !== p.id && a.seller_id !== p.id)
      n = { type: 'outbid', icon: 'ph-arrow-fat-up', text: `มีคนบิดแซงคุณใน "${a.title}" ราคาตอนนี้ ${baht(a.current_price)}` };
    if (!n) continue;
    n.key = `${n.type}:${a.id}:${a.current_price}`;
    n.id = a.id;
    if (!seen.has(n.key)) notes.items.push(n);
  }
  /* ถาม-ตอบ (js/questions.js) ขึ้นก่อน เพราะมีคนรอคำตอบอยู่ */
  notes.items.unshift(...notes.qa.filter(n => !seen.has(n.key)));
}
function notesHTML() {
  if (!notes.items.length) return '';
  return `<section class="au-notes" aria-label="แจ้งเตือน">
    <div class="au-notes-head"><b><i class="ph-fill ph-bell-ringing"></i> แจ้งเตือน (${notes.items.length})</b>
      <button type="button" class="mb-link" id="au-notes-clear">ปิดทั้งหมด</button></div>
    ${notes.items.map(n => `<div class="au-note-row au-note-${n.type}">
      <a href="#${esc(n.href || 'auction/' + n.id)}" data-key="${esc(n.key)}"${n.qa ? ` data-qa="${esc(n.id)}"` : ''}><i class="ph-fill ${n.icon}"></i><span>${esc(n.text)}</span></a>
      <button type="button" class="au-note-x" data-key="${esc(n.key)}" aria-label="ปิดแจ้งเตือนนี้">&times;</button></div>`).join('')}
  </section>`;
}
function bindNotes(root) {
  const drop = keys => { markSeen(keys); notes.items = notes.items.filter(n => !keys.includes(n.key)); };
  root.querySelectorAll('.au-note-row a').forEach(a => a.addEventListener('click', () => {
    if (a.dataset.qa) window.ldQA.jump(a.dataset.qa);
    drop([a.dataset.key]);
  }));
  root.querySelectorAll('.au-note-x').forEach(b => b.addEventListener('click', () => { drop([b.dataset.key]); renderList(); }));
  const c = root.querySelector('#au-notes-clear');
  if (c) c.addEventListener('click', () => { drop(notes.items.map(n => n.key)); renderList(); });
}

function filtered() {
  const now = Date.now();
  const f = list.filter;
  let xs = list.items;
  if (f === 'ended') return xs.filter(isEnded).sort((a, b) => new Date(b.ends_at) - new Date(a.ends_at));
  xs = xs.filter(a => !isEnded(a));
  if (f === 'soon') return xs.filter(a => new Date(a.ends_at).getTime() - now < 24 * 3600 * 1000);
  if (CATEGORIES.includes(f)) return xs.filter(a => a.category === f);
  return xs;
}

function cardHTML(a) {
  return `
    <a class="au-card" href="#auction/${a.id}">
      <div class="au-card-photo">${photoHTML(a)}${(a.image_urls || []).length > 1 ? `<span class="au-card-n"><i class="ph ph-images"></i>${a.image_urls.length}</span>` : ""}
        <span class="au-card-time">${isEnded(a) ? 'ปิดแล้ว' : `⏱ <span data-ends="${esc(a.ends_at)}">${leftText(a.ends_at)}</span>`}</span>
      </div>
      <div class="au-card-body">
        <b>${esc(a.title)}</b>
        <small>${esc(a.seller_code)} · ${esc(nameOf(a.seller))}</small>
        <div class="au-card-price"><span>${a.bid_count ? `${a.bid_count} บิด` : 'ราคาเริ่ม'}</span><b>${baht(a.current_price)}</b></div>
        ${a.buy_now_price && !isEnded(a) ? `<span class="au-card-bn"><i class="ph-fill ph-lightning"></i><span>ปิดด่วน ${baht(a.buy_now_price)}</span></span>` : ''}
      </div>
    </a>`;
}

function renderList() {
  const root = $('#auction-root');
  const p = me();
  const live = list.items.filter(a => !isEnded(a));
  const featured = [...live].sort((a, b) => b.bid_count - a.bid_count || new Date(a.ends_at) - new Date(b.ends_at))[0];
  const items = filtered().filter(a => !(list.filter === 'live' && featured && a.id === featured.id));
  const chips = [['live', 'กำลังประมูล'], ['soon', 'ใกล้ปิด (24 ชม.)'], ...CATEGORIES.map(c => [c, c]), ['ended', 'ปิดแล้ว']];
  root.innerHTML = `
    <div class="au-head">
      <div><div class="au-eyebrow">Live Auctions</div><h1 class="au-h1">ประมูลด้วง</h1></div>
      <button type="button" class="btn au-gold" id="au-new"><i class="ph ph-plus"></i>ลงประมูล</button>
    </div>
    ${notesHTML()}
    ${window.ldNotice ? window.ldNotice.banner() : ''}
    ${featured && list.filter === 'live' ? featuredHTML(featured) : ''}
    <div class="au-chips" role="group" aria-label="กรองรายการประมูล">
      ${chips.map(([k, l]) => `<button type="button" class="au-chip${list.filter === k ? ' on' : ''}" data-f="${esc(k)}">${esc(l)}</button>`).join('')}
    </div>
    ${list.filter === 'ended' && !list.ended ? '<div class="skel skel-row"></div><div class="skel skel-row"></div>' : items.length ? `<div class="au-grid">${items.map(cardHTML).join('')}</div>` : `
      <div class="mb-empty"><i class="ph-fill ph-gavel"></i>
        <p>${list.items.length || !list.ended ? 'ยังไม่มีรายการในหมวดนี้' : 'ยังไม่มีรายการประมูล'}</p>
        ${p && p.twb_code ? '<button type="button" class="btn primary" id="au-new-2">ลงประมูลรายการแรก</button>' : ''}
      </div>`}`;
  bindNotes(root);
  root.querySelectorAll('.au-chip').forEach(b => b.addEventListener('click', () => { list.filter = b.dataset.f; showList(); }));
  $('#au-new').addEventListener('click', openCreate);
  const n2 = $('#au-new-2'); if (n2) n2.addEventListener('click', openCreate);
  const fb = $('#au-feat-bid'); if (fb) fb.addEventListener('click', () => window.go('auction/' + featured.id));
}

function featuredHTML(a) {
  return `
    <section class="au-feat" aria-label="ประมูลเด่น">
      <a class="au-feat-photo" href="#auction/${a.id}">${photoHTML(a, 80)}</a>
      <div class="au-feat-info">
        <div class="au-badges">${statusBadge(a)}<span class="au-badge au-badge-gold"><i class="ph-fill ph-seal-check"></i>${esc(a.seller_code)}</span>${a.buy_now_price ? `<span class="au-badge au-badge-gold"><i class="ph-fill ph-lightning"></i><span>ปิดด่วน ${baht(a.buy_now_price)}</span></span>` : ''}</div>
        <h2><a href="#auction/${a.id}">${esc(a.title)}</a></h2>
        <p>${esc(a.description).slice(0, 160)}</p>
        <div class="au-stats">
          <div><small>ราคาตอนนี้</small><b class="gold">${baht(a.current_price)}</b></div>
          <div><small>จำนวนบิด</small><b>${a.bid_count}</b></div>
          <div><small>ปิดใน</small><b data-ends="${esc(a.ends_at)}">${leftText(a.ends_at)}</b></div>
        </div>
        <button type="button" class="btn au-gold" id="au-feat-bid">ดูและบิด<i class="ph ph-arrow-right"></i></button>
      </div>
    </section>`;
}

async function showList() {
  stopDetail();
  const root = $('#auction-root');
  if (!list.loaded) root.innerHTML = '<div class="skel skel-row"></div><div class="skel skel-row"></div>';
  const still = () => current.tab === 'auction' && !current.arg;
  try {
    if (listStale()) await loadAuctions();
    if (!still()) return; /* เปิดรายการอื่นไปแล้วระหว่างโหลด */
    buildNotes();
    renderList();
    if (list.filter !== 'ended' || list.ended) return;
    await loadEnded();
    if (still()) renderList();
  } catch (err) { if (still()) root.innerHTML = `<div class="empty">โหลดรายการประมูลไม่สำเร็จ: ${esc(err.message)}</div>`; }
}

/* ================= หน้ารายละเอียด + บิด ================= */

/* ดึงราคาล่าสุดระหว่างเปิดหน้ารายการ: ทุก 30 วิ และทุก 10 วิช่วง 10 นาทีสุดท้าย
   แบบปิดตรงเวลา: นาทีสุดท้ายถี่ขึ้นเป็นทุก 3 วิ เพราะไม่มีเวลาต่อให้เห็นราคาใหม่ทัน (เพิ่มราว 14 คำขอต่อคนต่อรายการ)
   แต่ละรอบถามแค่แถวเดียวว่ามีอะไรเปลี่ยนไหม เปลี่ยนแล้วค่อยโหลดรายละเอียดกับประวัติบิด
   หยุดเมื่อสลับไปแท็บอื่นหรือประมูลปิด กลับมาที่แท็บแล้วเช็กให้ทันที */
const POLL_FAR = 30000, POLL_NEAR = 10000, NEAR_END = 10 * 60 * 1000;
const POLL_LAST = 3000, LAST_MIN = 60 * 1000;
const PROBE = ['title', 'category', 'description', 'current_price', 'bid_count', 'leader_id', 'ends_at', 'cancelled'];
const probeSig = a => JSON.stringify(PROBE.map(k => a[k]));
let detailTimer = null;
const watch = { id: null, a: null, sig: null, at: 0, stale: false };
const typingBid = () => !!document.activeElement && document.activeElement.id === 'au-amount';

function stopDetail() { clearTimeout(detailTimer); watch.id = null; }
function schedulePoll() {
  clearTimeout(detailTimer);
  if (!watch.id || document.hidden) return;
  const left = watch.a ? new Date(watch.a.ends_at).getTime() - Date.now() : 0;
  let wait = left > NEAR_END ? POLL_FAR : left > 0 ? Math.min(POLL_NEAR, left + 1000) : POLL_NEAR;
  if (left > 0 && watch.a.hard_close) wait = left <= LAST_MIN ? Math.min(POLL_LAST, left + 1000) : Math.min(wait, left - LAST_MIN + 100);
  detailTimer = setTimeout(poll, wait);
}
async function poll() {
  const id = watch.id;
  if (!id || document.hidden) return;
  watch.at = Date.now();
  let changed = !watch.a || isEnded(watch.a) || (watch.stale && !typingBid());
  if (!changed) {
    const { data, error } = await sb.from('auctions').select(PROBE.join(', ')).eq('id', id).maybeSingle();
    if (watch.id !== id) return;
    changed = !error && (!data || probeSig(data) !== watch.sig);
  }
  if (changed) await refreshDetail(id);
  if (watch.id === id) schedulePoll();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(detailTimer);
  else if (watch.id && Date.now() - watch.at >= POLL_NEAR) { clearTimeout(detailTimer); poll(); }
  else schedulePoll();
});

async function fetchDetail(id) {
  const [{ data: a, error }, { data: bids }] = await Promise.all([
    sb.from('auctions').select(DETAIL_COLS).eq('id', id).maybeSingle(),
    sb.from('auction_bids').select('id, amount, created_at, bidder:profiles(id, username, display_name, avatar_url)')
      .eq('auction_id', id).order('amount', { ascending: false }).limit(50),
  ]);
  if (error) throw error;
  return { a, bids: bids || [] };
}

/* ชื่อสมาชิกกดเข้าไปดูโปรไฟล์ได้ทุกที่ */
const profLink = p => p && p.id ? `<a class="au-plink" href="#profile/${esc(p.id)}">${esc(nameOf(p))}</a>` : esc(nameOf(p));

function contactHTML(title, p) {
  const fb = safeUrl(p && p.facebook_url);
  return `
    <div class="au-contact">
      <b>${esc(title)}</b>
      <div class="au-contact-row"><span class="au-av">${avatarHTML(p)}</span><span>${profLink(p)}${p && p.page_name ? ` · ${esc(p.page_name)}` : ''}</span></div>
      ${fb ? `<a class="btn primary" href="${esc(fb)}" target="_blank" rel="noopener"><i class="ph-fill ph-facebook-logo"></i>ทักทาง Facebook</a>` : ''}
      ${p && p.line_id ? `<div class="au-contact-line">Line ID: <b>${esc(p.line_id)}</b></div>` : ''}
      ${!fb && !(p && p.line_id) ? '<div class="au-contact-line">ยังไม่ได้ใส่ช่องทางติดต่อในโปรไฟล์</div>' : ''}
    </div>`;
}

function buyNowHTML(a) {
  if (!a.buy_now_price) return '';
  return `
    <div class="au-buynow">
      <div class="au-buynow-row"><div><small>ราคาปิดด่วน</small><b>${baht(a.buy_now_price)}</b></div>
        <button type="button" class="btn au-gold" id="au-buynow"><i class="ph-fill ph-lightning"></i>ปิดด่วน</button></div>
      <p>กดแล้วคุณชนะที่ราคานี้ และประมูลปิดทันที</p>
      <div class="err" id="au-buy-err"></div>
    </div>`;
}

/* เช็คก่อนบิด/ปิดด่วน: ล็อกอินแล้ว และโปรไฟล์มีชื่อเพจกับลิงก์ Facebook ที่ใช้ได้ */
function readyToBid(errEl) {
  errEl.textContent = '';
  const prof = me();
  if (!prof) { window.openAuthModal('login'); return false; }
  if (!prof.page_name || !prof.facebook_url) {
    errEl.textContent = 'กรอกชื่อเพจและลิงก์ Facebook ในโปรไฟล์ให้ครบก่อนบิด';
    window.openProfileModal();
    return false;
  }
  if (!window.isFacebookUrl(prof.facebook_url)) {
    errEl.textContent = 'ลิงก์ Facebook ในโปรไฟล์ไม่ถูกต้อง แก้เป็นลิงก์เพจหรือโปรไฟล์ Facebook ของคุณก่อนบิด';
    toast(errEl.textContent);
    window.openProfileModal();
    return false;
  }
  return true;
}

const bidLabel = a => `ราคาที่จะบิด (ขั้นต่ำ ${baht(minBid(a))} · สูงสุด ${baht(maxBid(a))})`;

/* กติกาตอนท้ายที่ผู้ขายเลือก (บังคับจริงที่ place_bid) */
const RULE_NOTE = {
  extend: 'ถ้ามีคนบิดใน 5 นาทีสุดท้าย เวลาปิดจะเลื่อนเป็น 5 นาทีนับจากบิดนั้น',
  hard: 'บิดได้ถึงวินาทีสุดท้าย ไม่มีการต่อเวลา',
};
const ruleHTML = a => `<div class="au-rule">${a.hard_close
  ? '<i class="ph-fill ph-timer"></i><div><b>ปิดตรงเวลา</b><span>' + RULE_NOTE.hard + '</span></div>'
  : '<i class="ph-fill ph-clock-clockwise"></i><div><b>ต่อเวลา 5 นาที</b><span>' + RULE_NOTE.extend + '</span></div>'}</div>`;

function renderDetail(a, bids) {
  const root = $('#au-live');
  const p = me();
  const ended = isEnded(a);
  const mineSeller = p && p.id === a.seller_id;
  const mineLeader = p && p.id === a.leader_id;
  let action = '';
  if (a.cancelled) {
    action = '<div class="au-note">รายการนี้ถูกยกเลิกแล้ว</div>';
  } else if (ended) {
    action = a.bid_count
      ? `<div class="au-win"><i class="ph-fill ph-trophy"></i><div><small>${boughtNow(a) ? 'ผู้ซื้อปิดด่วน' : 'ผู้ชนะประมูล'}</small><b>${profLink(a.leader)}</b> ที่ ${baht(a.current_price)}</div></div>`
      : '<div class="au-note">ปิดประมูลแล้ว ไม่มีคนบิด</div>';
    if (a.bid_count && mineSeller) action += contactHTML('ติดต่อผู้ชนะเพื่อนัดส่งและชำระเงิน', a.leader);
    if (a.bid_count && mineLeader) action += contactHTML('ยินดีด้วย! ติดต่อผู้ขายเพื่อชำระเงินและนัดส่ง', a.seller);
    if (a.bid_count && mineLeader) action += `<a class="btn ghost" id="au-review" href="#profile/${esc(a.seller_id)}" style="justify-content:center">หลังได้ของแล้ว รีวิวผู้ขาย ${esc(a.seller_code)}</a>`;
  } else if (mineSeller) {
    action = `<div class="au-note">นี่คือรายการของคุณ${a.bid_count ? '' : ' · ยังไม่มีคนบิด'}</div>
      ${a.buy_now_price ? `<div class="au-note"><i class="ph-fill ph-lightning"></i> <span>ราคาปิดด่วน ${baht(a.buy_now_price)}</span></div>` : ''}
      <button type="button" class="btn primary au-share-btn" style="justify-content:center"><i class="ph-fill ph-share-network"></i>แชร์ลิงก์ประมูลนี้</button>
      ${a.bid_count ? '' : `<button type="button" class="btn ghost" id="au-edit" style="justify-content:center"><i class="ph ph-pencil-simple"></i>แก้ไขรายละเอียด</button>
      <button type="button" class="btn ghost" id="au-cancel" style="color:#d13a4a">ยกเลิกรายการนี้</button>`}`;
  } else if (mineLeader) {
    action = `<div class="au-lead"><i class="ph-fill ph-crown"></i>คุณเป็นผู้นำอยู่ที่ ${baht(a.current_price)}</div>` + buyNowHTML(a);
  } else if (a.buy_now_price && minBid(a) >= a.buy_now_price) {
    action = buyNowHTML(a); /* ขั้นบิดถัดไปถึงราคาปิดด่วนแล้ว เหลือทางเดียวคือปิดด่วน */
  } else {
    action = `
      <form class="au-bid" id="au-bid-form">
        <label for="au-amount" id="au-amount-label">${bidLabel(a)}</label>
        <div class="au-bid-row">
          <input id="au-amount" type="number" inputmode="numeric" min="${minBid(a)}" max="${maxBid(a)}" step="1" value="${minBid(a)}" required>
          <button type="submit" class="btn au-gold" id="au-bid-btn">บิดเลย</button>
        </div>
        <div class="au-quick">${[0, 1, 2].map(k => minBid(a) + k * a.min_increment).filter(v => v <= maxBid(a) && v !== a.buy_now_price)
          .map(v => `<button type="button" class="au-chip" data-v="${v}">${baht(v)}</button>`).join('')}</div>
        <div class="err" id="au-bid-err"></div>
      </form>${buyNowHTML(a)}`;
  }
  root.innerHTML = `
    <div class="au-topbar"><button type="button" class="mb-back" id="au-back"><i class="ph ph-arrow-left"></i>รายการประมูลทั้งหมด</button>
      <button type="button" class="au-share au-share-btn"><i class="ph ph-share-network"></i>แชร์</button></div>
    <div class="au-detail">
      <div class="au-detail-photo">${galleryHTML(a)}</div>
      <div class="au-detail-info">
        <div class="au-badges">${statusBadge(a)}<span class="au-badge au-badge-cat">${esc(a.category)}</span></div>
        <h1 class="au-h1">${esc(a.title)}</h1>
        <a class="au-seller" href="#profile/${a.seller_id}">
          <span class="au-av">${avatarHTML(a.seller)}</span>
          <span><b>${esc(nameOf(a.seller))}</b><small><i class="ph-fill ph-seal-check"></i> ${esc(a.seller_code)} · ดูโปรไฟล์และรีวิว</small></span>
        </a>
        <div class="au-stats light">
          <div><small id="au-price-label">${a.bid_count ? 'ราคาตอนนี้' : 'ราคาเริ่ม'}</small><b class="green" id="au-price">${baht(a.current_price)}</b></div>
          <div><small>จำนวนบิด</small><b id="au-count">${a.bid_count}</b></div>
          <div><small>${ended ? 'ปิดเมื่อ' : 'ปิดใน'}</small><b id="au-left" ${ended ? '' : `data-ends="${esc(a.ends_at)}"`}>${ended ? fmtDate(a.ends_at) : leftText(a.ends_at)}</b></div>
        </div>
        ${ended ? '' : ruleHTML(a)}
        <div class="au-actions">${action}</div>
        ${mineSeller || ended ? '' : '<button type="button" class="btn ghost qa-jump"><i class="ph ph-chat-circle-dots"></i>ถามผู้ขาย</button>'}
        <p class="au-fine">ขั้นบิด ${baht(a.min_increment)} · บิดได้ครั้งละไม่เกิน +${baht(raiseOf(a))} · เว็บไม่ได้ถือเงิน ผู้ซื้อและผู้ขายติดต่อกันเองหลังปิดประมูล</p>
      </div>
    </div>
    <div class="au-detail-lower">
      <section class="au-box"><h2>รายละเอียด</h2><p class="au-desc">${esc(a.description) || '<span style="color:var(--text-3)">ผู้ขายไม่ได้ใส่รายละเอียด</span>'}</p></section>
      <section class="au-box"><h2>ประวัติการบิด</h2>
        ${bids.length ? `<ol class="au-bids">${bids.map((b, i) => `
          <li${i === 0 ? ' class="top"' : ''}><span class="au-av">${avatarHTML(b.bidder)}</span>
            <span class="who">${profLink(b.bidder)}<small>${fmtDate(b.created_at)}</small></span><b>${baht(b.amount)}</b></li>`).join('')}</ol>`
          : '<p class="au-desc" style="color:var(--text-3)">ยังไม่มีคนบิด เป็นคนแรกเลย</p>'}
      </section>
    </div>`;

  bindGallery(root, a);
  $('#au-back').addEventListener('click', () => window.go('auction'));
  const rv = $('#au-review'); if (rv) rv.addEventListener('click', () => { prof.tab = 'reviews'; }); /* เปิดโปรไฟล์ที่แท็บรีวิวเลย */
  root.querySelectorAll('.au-share-btn').forEach(b => b.addEventListener('click', () => shareAuction(a)));
  const edit = $('#au-edit');
  if (edit) edit.addEventListener('click', () => openEdit(a));
  const cancel = $('#au-cancel');
  if (cancel) cancel.addEventListener('click', async () => {
    if (!window.confirm('ยกเลิกรายการประมูลนี้?')) return;
    const { error } = await sb.rpc('cancel_auction', { p_auction_id: a.id });
    if (error) { toast(error.message); return; }
    toast('ยกเลิกแล้ว');
    expireList();
    window.go('auction');
  });
  const buy = $('#au-buynow');
  if (buy) buy.addEventListener('click', () => { if (readyToBid($('#au-buy-err'))) openBidConfirm(a, a.buy_now_price); });
  const form = $('#au-bid-form');
  if (form) {
    form.querySelectorAll('.au-chip').forEach(c => c.addEventListener('click', () => { $('#au-amount').value = c.dataset.v; }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const errEl = $('#au-bid-err');
      if (!readyToBid(errEl)) return;
      const amount = parseInt($('#au-amount').value, 10);
      if (!amount || amount < minBid(a)) { errEl.textContent = `ต้องบิดอย่างน้อย ${baht(minBid(a))}`; return; }
      if (amount > maxBid(a)) { errEl.textContent = `บิดได้ครั้งละไม่เกิน +${baht(raiseOf(a))} (สูงสุด ${baht(maxBid(a))})`; return; }
      openBidConfirm(a, amount);
    });
  }
}

/* หน้ายืนยันก่อนบิด: ครั้งแรกของแต่ละรายการต้องติ๊กรับว่าจะซื้อจริงก่อน ปุ่มยืนยันถึงกดได้
   ครั้งต่อไปในรายการเดิมแสดงแค่ยอดเงินให้ยืนยัน (จำไว้ในเครื่อง แยกตามบัญชี) */
const agreedKey = a => `ld-bid-ok:${me().id}:${a.id}`;
function hasAgreed(a) { try { return localStorage.getItem(agreedKey(a)) === '1'; } catch { return false; } }
function saveAgreed(a) { try { localStorage.setItem(agreedKey(a), '1'); } catch {} }

function openBidConfirm(a, amount) {
  const buying = amount === a.buy_now_price; /* ปิดด่วน: ต้องติ๊กรับทุกครั้ง เพราะกดแล้วจบเลย */
  const agreed = !buying && hasAgreed(a);
  if (document.activeElement) document.activeElement.blur();
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="au-ov"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="bc-title">
    <button type="button" class="close" id="au-x" aria-label="ปิด">&times;</button>
    <h3 id="bc-title">${buying ? 'ยืนยันปิดด่วน' : 'ยืนยันการบิด'}</h3>
    <div class="bc-item"><span class="bc-photo">${photoHTML(a, 28)}</span>
      <span><b data-no-tr>${esc(a.title)}</b><small>ผู้ขาย <span data-no-tr>${esc(nameOf(a.seller))}</span></small></span></div>
    <div class="bc-amount"><small>${buying ? 'ราคาปิดด่วนที่คุณต้องจ่าย' : 'ยอดที่คุณจะบิด'}</small><b>${baht(amount)}</b></div>
    ${agreed ? '<p class="bc-agreed">ถ้าชนะ ต้องซื้อจริงตามยอดนี้</p>' : `<label class="bc-check"><input type="checkbox" id="bc-ok">
      <span>${buying ? '<b>ฉันซื้อจริงที่ราคานี้</b><small>กดแล้วประมูลปิดทันที ยกเลิกเองไม่ได้ ฉันจะติดต่อผู้ขายและจ่ายเงิน</small>'
        : '<b>ถ้าชนะ ต้องซื้อจริง</b><small>ฉันจะติดต่อผู้ขายและจ่ายเงินตามยอดที่บิดนี้</small>'}</span></label>`}
    <div class="modal-actions">
      <button type="button" class="btn ghost" id="bc-cancel">${buying ? 'ยังไม่ซื้อ' : 'กลับไปแก้'}</button>
      <button type="button" class="btn primary" id="bc-go"${agreed ? '' : ' disabled'}>${buying ? 'ยืนยันปิดด่วน' : 'ยืนยันบิด'}</button>
    </div>
  </div></div>`;
  const ov = $('#au-ov'), ok = $('#bc-ok'), go = $('#bc-go');
  let sending = false;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    ov.remove();
  };
  const dismiss = () => { if (!sending) close(); };
  const onKey = e => { if (e.key === 'Escape') dismiss(); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);
  $('#au-x').addEventListener('click', dismiss);
  $('#bc-cancel').addEventListener('click', dismiss);
  ov.addEventListener('click', e => { if (e.target === ov) dismiss(); });
  if (ok) ok.addEventListener('change', () => { go.disabled = sending || !ok.checked; });
  (ok || $('#bc-cancel')).focus();
  go.addEventListener('click', async () => {
    if (sending || (ok && !ok.checked)) return;
    sending = true;
    if (!buying) saveAgreed(a);
    go.disabled = true;
    go.textContent = buying ? 'กำลังปิดด่วน...' : 'กำลังบิด...';
    let error;
    try { ({ error } = await sb.rpc('place_bid', { p_auction_id: a.id, p_amount: amount })); }
    catch (err) { error = err; }
    close();
    expireList();
    toast(error ? error.message : buying ? `ปิดด่วนสำเร็จ คุณชนะที่ ${baht(amount)}` : `บิด ${baht(amount)} แล้ว`);
    if (location.hash !== '#auction/' + a.id) return;
    await refreshDetail(a.id);
    /* ใส่ข้อความหลังโหลดราคาใหม่ ไม่งั้นจะถูกล้างไปพร้อมฟอร์มเดิม */
    const errEl = error && ($(buying ? '#au-buy-err' : '#au-bid-err') || $('#au-bid-err'));
    if (errEl) errEl.textContent = error.message;
  });
}

function livePrice(a) {
  $('#au-price-label').textContent = a.bid_count ? 'ราคาตอนนี้' : 'ราคาเริ่ม';
  $('#au-price').textContent = baht(a.current_price);
  $('#au-count').textContent = a.bid_count;
  const left = $('#au-left'), inp = $('#au-amount');
  if (left) { left.dataset.ends = a.ends_at; left.textContent = leftText(a.ends_at); }
  if (!inp) return;
  inp.min = minBid(a); inp.max = maxBid(a);
  $('#au-amount-label').textContent = bidLabel(a);
}

/* #au-live วาดใหม่เมื่อราคาเปลี่ยน ส่วน #au-qa (ถาม-ตอบ) อยู่นอกกรอบนั้น คนที่กำลังพิมพ์คำถามจึงไม่ถูกขัด */
async function refreshDetail(id) {
  const live = $('#au-live');
  const still = () => live && live.isConnected && current.arg === id;
  try {
    const { a, bids } = await fetchDetail(id);
    if (!still()) return; /* เปลี่ยนหน้าไปแล้วระหว่างโหลด */
    if (!a) { live.innerHTML = '<div class="empty">ไม่พบรายการประมูลนี้</div>'; stopDetail(); return; }
    syncList(a);
    watch.at = Date.now();
    if (typingBid() && watch.a && !isEnded(a)) {
      /* กำลังพิมพ์ราคาอยู่: ไม่วาดฟอร์มใหม่ แค่อัปเดตราคาให้เห็น วาดเต็มรอบถัดไปหลังพิมพ์เสร็จ */
      Object.assign(watch.a, a);
      Object.assign(watch, { sig: probeSig(a), stale: true });
      livePrice(watch.a);
    } else {
      /* อัปเดตราคา แต่เก็บกรอบรูปเดิมไว้ ไม่โหลดรูปซ้ำ */
      const sig = a.id + '|' + JSON.stringify(photosOf(a));
      const oldBox = document.querySelector('.au-detail-photo');
      renderDetail(a, bids);
      Object.assign(watch, { a, sig: probeSig(a), stale: false });
      const box = document.querySelector('.au-detail-photo');
      if (oldBox && box && oldBox.dataset.sig === sig) box.replaceWith(oldBox);
      else if (box) box.dataset.sig = sig;
    }
    window.ldQA.mount($('#au-qa'), { kind: 'auction', id: a.id, sellerId: a.seller_id, open: !isEnded(a) });
    if (isEnded(a)) stopDetail();
  } catch (err) {
    watch.sig = null; /* รอบถัดไปโหลดใหม่ทั้งหน้า ไม่ค้างที่ข้อความนี้ */
    if (still()) live.innerHTML = `<div class="empty">โหลดไม่สำเร็จ: ${esc(err.message)}</div>`;
  }
}

/* แชร์ลิงก์ประมูล: มือถือเปิดเมนูแชร์ของเครื่อง (Facebook/Line ฯลฯ) คอมคัดลอกลิงก์ */
async function shareAuction(a) {
  const url = window.shareUrl('a', a.id);
  const text = `ประมูล ${a.title} ราคาตอนนี้ ${baht(a.current_price)} ที่ LIANGDUANG`;
  if (navigator.share) {
    try { await navigator.share({ title: a.title, text, url }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว วางในโพสต์หรือแชทได้เลย'); }
  catch { window.prompt('คัดลอกลิงก์นี้', url); }
}

async function showDetail(id) {
  stopDetail();
  $('#auction-root').innerHTML = '<div id="au-live"><div class="skel" style="height:320px"></div></div><div id="au-qa"></div>';
  Object.assign(watch, { id, a: null, sig: null, at: Date.now(), stale: false });
  await refreshDetail(id); /* ปิดแล้วหรือไม่พบรายการ จะเรียก stopDetail เอง */
  if (watch.id === id) schedulePoll();
}

/* ================= ลงประมูลใหม่ ================= */

function closeModal() { $('#modal-slot').innerHTML = ''; }

function needTwbModal(title = 'ต้องมีรหัส TWB ก่อนลงประมูล') {
  const p = me();
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="au-ov"><div class="modal">
    <button type="button" class="close" id="au-x">&times;</button>
    <h3>${esc(title)}</h3>
    <p class="sub">${p && p.twb_requested
      ? `ส่งคำขอผูกรหัส ${esc(p.twb_requested)} แล้ว รอแอดมินอนุมัติครับ`
      : 'ถ้ามีรหัส TWB อยู่แล้ว ไปที่โปรไฟล์แล้วกรอกรหัสเพื่อขอผูกกับบัญชีนี้ ถ้ายังไม่มี สมัครรหัสได้ที่แท็บรหัสซื้อขาย'}</p>
    <div class="modal-actions">
      <a class="btn ghost" href="#credit" id="au-to-credit">สมัครรหัส TWB</a>
      <a class="btn primary" href="#profile" id="au-to-profile">ไปที่โปรไฟล์</a>
    </div>
  </div></div>`;
  $('#au-x').addEventListener('click', closeModal);
  $('#au-ov').addEventListener('click', e => { if (e.target.id === 'au-ov') closeModal(); });
  $('#au-to-credit').addEventListener('click', closeModal);
  $('#au-to-profile').addEventListener('click', closeModal);
}

/* ช่องเลือกรูปในฟอร์มลงประมูล/โพสต์ขาย (ใช้ #au-file กับ #au-photos ในฟอร์ม) คืนรายการรูปที่เลือกไว้ */
function photoPicker(btn) {
  const files = [];
  const drawPhotos = () => {
    const box = $('#au-photos');
    box.innerHTML = files.map((f, i) => `
      <div class="au-photo"><img src="${f.url}" alt="รูปที่ ${i + 1}">${i === 0 ? '<span class="au-photo-cover">ปก</span>' : ''}
        <button type="button" class="au-photo-x" data-i="${i}" aria-label="ลบรูปที่ ${i + 1}">&times;</button></div>`).join('')
      + (files.length < MAX_PHOTOS ? `<label class="au-photo au-photo-add" for="au-file"><i class="ph ph-camera"></i><span>${files.length ? 'เพิ่มรูป' : 'เพิ่มรูป (สูงสุด 5)'}</span></label>` : '');
    box.querySelectorAll('.au-photo-x').forEach(b => b.addEventListener('click', () => {
      URL.revokeObjectURL(files[+b.dataset.i].url);
      files.splice(+b.dataset.i, 1); drawPhotos();
    }));
  };
  drawPhotos();
  $('#au-file').addEventListener('change', async () => {
    const picked = [...$('#au-file').files].filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
    $('#au-file').value = '';
    const room = MAX_PHOTOS - files.length;
    if (picked.length > room) toast(`ลงได้สูงสุด ${MAX_PHOTOS} รูป เลือกไว้ ${room} รูปแรก`);
    btn.disabled = true;
    try {
      /* รูป .heic จากมือถือ แปลงเป็น jpeg ก่อน ให้รูปตัวอย่างขึ้นและอัปโหลดได้ */
      for (const f of picked.slice(0, room)) {
        let file = f;
        try { file = await window.ldPrepareImage(f); }
        catch (err) { toast(err.message || 'แปลงรูปไม่สำเร็จ'); continue; }
        files.push({ file, url: URL.createObjectURL(file) });
        drawPhotos();
      }
    } finally { btn.disabled = false; }
    drawPhotos();
  });
  return files;
}

/* ประหยัดโควตา Supabase: รูปเต็มย่อเหลือด้านยาว 1080px (webp)
   หน้ารวมใช้รูปปกขนาดเล็ก 640px แยกต่างหาก (jpeg เพราะใช้เป็นรูปตัวอย่างลิงก์ใน Line / Facebook ด้วย) รูปเต็มโหลดเฉพาะตอนเปิดดูรายละเอียด */
async function uploadPhotos(files, r2Only = false) {
  const stamp = Date.now();
  const up = async (blob, name) => {
    /* ส่งไป Cloudflare R2 ก่อน (โหลดรูปฟรีไม่จำกัด) ถ้า R2 ยังไม่พร้อมหรือมีปัญหา ใช้ Supabase Storage แทน */
    const r2 = await window.uploadR2(blob, name).catch(() => null);
    if (r2) return r2;
    if (r2Only) throw new Error('อัปโหลดรูปไม่สำเร็จ ลองใหม่อีกครั้ง');
    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${me().id}/${stamp}-${name}.${ext}`;
    const { error: upErr } = await sb.storage.from('auction-images').upload(path, blob, { contentType: blob.type || 'image/jpeg', cacheControl: '31536000' });
    if (upErr) throw new Error('อัปโหลดรูปไม่สำเร็จ: ' + upErr.message);
    return sb.storage.from('auction-images').getPublicUrl(path).data.publicUrl;
  };
  const [thumb, ...full] = await Promise.all([
    window.resizeImage(files[0].file, 640, 0.7, 'image/jpeg').then(b => up(b, 'cover')),
    ...files.map((f, i) => window.resizeImage(f.file, 1080, 0.76, 'image/webp').then(b => up(b, i + 1))),
  ]);
  return { imageUrl: thumb, imageUrls: full };
}

function openCreate() {
  const p = me();
  if (!p) { window.openAuthModal('login'); return; }
  if (!p.twb_code) { needTwbModal(); return; }
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="au-ov"><div class="modal" style="max-width:480px">
    <button type="button" class="close" id="au-x">&times;</button>
    <h3>ลงประมูลใหม่</h3>
    <p class="sub">ในนามรหัส ${esc(p.twb_code)} · ลงแล้วแก้ราคา/เวลาไม่ได้ ยกเลิกได้เฉพาะตอนที่ยังไม่มีคนบิด</p>
    <form id="au-form">
      <input type="file" id="au-file" accept="image/*" multiple hidden>
      <div class="au-photos" id="au-photos"></div>
      <p class="au-fine" style="margin:4px 0 0">ลงได้สูงสุด ${MAX_PHOTOS} รูป รูปแรกเป็นรูปปก ระบบย่อรูปให้อัตโนมัติ</p>
      <label for="au-title">ชื่อรายการ *</label><input id="au-title" required minlength="3" maxlength="80" placeholder="เช่น เฮอร์คิวลิส ตัวผู้ 150 mm">
      <label for="au-cat">หมวด</label>
      <select id="au-cat">${CATEGORIES.map(c => `<option>${c}</option>`).join('')}</select>
      <label for="au-desc">รายละเอียด</label><textarea id="au-desc" maxlength="1000" rows="4" placeholder="สายเลือด วันออกดักแด้ สภาพ การจัดส่ง"></textarea>
      <div class="au-2col">
        <div><label for="au-start">ราคาเริ่ม (บาท) *</label><input id="au-start" type="number" inputmode="numeric" min="1" required></div>
        <div><label for="au-inc">ขั้นบิดขั้นต่ำ (บาท) *</label><input id="au-inc" type="number" inputmode="numeric" min="1" value="50" required></div>
      </div>
      <label for="au-max">บิดสูงสุดต่อครั้ง (บาท)</label><input id="au-max" type="number" inputmode="numeric" min="1" value="100" required>
      <p class="au-fine" style="margin:4px 0 0">กันคนบิดกระโดดทีเดียวสูงเกินไป แต่ละครั้งบิดขึ้นได้ไม่เกินจำนวนนี้ (ต้องไม่น้อยกว่าขั้นบิด)</p>
      <label for="au-bn">ราคาปิดด่วน (บาท) ไม่บังคับ</label><input id="au-bn" type="number" inputmode="numeric" min="1" max="10000000" placeholder="เว้นว่างไว้ถ้าไม่ต้องการ">
      <p class="au-fine" style="margin:4px 0 0">ใครกดซื้อที่ราคานี้ชนะเลย ประมูลปิดทันที ไม่ต้องรอหมดเวลา</p>
      <label for="au-dur">ระยะเวลาประมูล</label>
      <select id="au-dur">${[[1, '1 ชั่วโมง'], [3, '3 ชั่วโมง'], [12, '12 ชั่วโมง'], ...[1, 2, 3, 4, 5, 6, 7].map(d => [d * 24, `${d} วัน`])]
        .map(([h, l]) => `<option value="${h}"${h === 72 ? ' selected' : ''}>${l}</option>`).join('')}
        <option value="custom">กำหนดวันเวลาปิดเอง...</option></select>
      <div id="au-ends-wrap" hidden>
        <label for="au-ends">วันเวลาปิดประมูล</label>
        <input id="au-ends" type="datetime-local">
        <p class="au-fine" style="margin:4px 0 0">เลือกได้ตั้งแต่ 1 ชั่วโมง ถึง 7 วันจากตอนนี้ (เวลาประเทศไทย)</p>
      </div>
      <label for="au-rule">ถ้ามีคนบิดตอนใกล้ปิด</label>
      <select id="au-rule"><option value="extend">ต่อเวลา 5 นาที</option><option value="hard">ปิดตรงเวลา</option></select>
      <p class="au-fine" id="au-rule-note" style="margin:4px 0 0">${RULE_NOTE.extend}</p>
      <div class="err" id="au-err"></div>
      <div class="modal-actions"><button type="submit" class="btn primary" id="au-submit" style="flex:1">ลงประมูล</button></div>
    </form>
  </div></div>`;
  $('#au-x').addEventListener('click', closeModal);
  $('#au-ov').addEventListener('click', e => { if (e.target.id === 'au-ov') closeModal(); });
  const files = photoPicker($('#au-submit'));
  $('#au-rule').addEventListener('change', e => { $('#au-rule-note').textContent = RULE_NOTE[e.target.value]; });
  /* เวลาปิดแบบกำหนดเอง: datetime-local ใช้เวลาท้องถิ่นของเครื่อง */
  const localVal = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('#au-dur').addEventListener('change', () => {
    const custom = $('#au-dur').value === 'custom';
    $('#au-ends-wrap').hidden = !custom;
    const inp = $('#au-ends');
    inp.required = custom;
    if (custom) {
      const now = Date.now();
      inp.min = localVal(new Date(now + 3600e3));
      inp.max = localVal(new Date(now + 7 * 86400e3));
      if (!inp.value) { const d = new Date(now + 86400e3); d.setMinutes(0, 0, 0); inp.value = localVal(d); }
    }
  });
  $('#au-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#au-err');
    const btn = $('#au-submit');
    errEl.textContent = '';
    if (parseInt($('#au-max').value, 10) < parseInt($('#au-inc').value, 10)) {
      errEl.textContent = 'บิดสูงสุดต่อครั้งต้องไม่น้อยกว่าขั้นบิดขั้นต่ำ'; return;
    }
    const buyNow = parseInt($('#au-bn').value, 10) || null;
    const buyNowMin = parseInt($('#au-start').value, 10) + parseInt($('#au-inc').value, 10);
    if (buyNow && buyNow < buyNowMin) {
      errEl.textContent = `ราคาปิดด่วนต้องไม่น้อยกว่า ${baht(buyNowMin)} (ราคาเริ่ม + ขั้นบิด)`; return;
    }
    let endsAt = null;
    if ($('#au-dur').value === 'custom') {
      const t = new Date($('#au-ends').value).getTime();
      if (!t || t < Date.now() + 3600e3 - 60e3 || t > Date.now() + 7 * 86400e3 + 60e3) {
        errEl.textContent = 'เวลาปิดต้องอยู่ระหว่าง 1 ชั่วโมง ถึง 7 วันจากตอนนี้'; return;
      }
      endsAt = new Date(t).toISOString();
    }
    btn.disabled = true;
    try {
      let imageUrl = null, imageUrls = [];
      if (files.length) {
        btn.textContent = 'กำลังอัปโหลดรูป...';
        ({ imageUrl, imageUrls } = await uploadPhotos(files));
      }
      const { data: id, error } = await sb.rpc('create_auction', {
        p_title: $('#au-title').value.trim(),
        p_category: $('#au-cat').value,
        p_description: $('#au-desc').value.trim(),
        p_image_url: imageUrl,
        p_image_urls: imageUrls,
        p_start_price: parseInt($('#au-start').value, 10),
        p_min_increment: parseInt($('#au-inc').value, 10),
        p_max_raise: parseInt($('#au-max').value, 10),
        p_duration_hours: endsAt ? 24 : parseInt($('#au-dur').value, 10),
        p_ends_at: endsAt,
        ...(buyNow && { p_buy_now_price: buyNow }),
        ...($('#au-rule').value === 'hard' && { p_hard_close: true }),
      });
      if (error) throw error;
      closeModal();
      toast('ลงประมูลแล้ว');
      list.loaded = false;
      window.go('auction/' + id);
    } catch (err) {
      errEl.textContent = err.message || 'ลงประมูลไม่สำเร็จ';
      btn.disabled = false;
      btn.textContent = 'ลงประมูล';
    }
  });
}

/* ผู้ขายแก้ชื่อ หมวด รายละเอียด ได้ก่อนมีบิดแรก (ฐานข้อมูลเช็คซ้ำใน update_auction) */
function openEdit(a) {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="au-ov"><div class="modal" style="max-width:480px">
    <button type="button" class="close" id="au-x">&times;</button>
    <h3>แก้ไขรายละเอียด</h3>
    <p class="sub">แก้ได้จนกว่าจะมีคนบิดครั้งแรก ราคาและเวลาปิดแก้ไม่ได้</p>
    <form id="au-edit-form">
      <label for="ae-title">ชื่อรายการ *</label><input id="ae-title" required minlength="3" maxlength="80" value="${esc(a.title)}">
      <label for="ae-cat">หมวด</label>
      <select id="ae-cat">${(CATEGORIES.includes(a.category) ? CATEGORIES : [a.category, ...CATEGORIES])
        .map(c => `<option${c === a.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <label for="ae-desc">รายละเอียด</label><textarea id="ae-desc" maxlength="1000" rows="5">${esc(a.description)}</textarea>
      <div class="err" id="ae-err"></div>
      <div class="modal-actions"><button type="submit" class="btn primary" id="ae-submit" style="flex:1">บันทึก</button></div>
    </form>
  </div></div>`;
  $('#au-x').addEventListener('click', closeModal);
  $('#au-ov').addEventListener('click', e => { if (e.target.id === 'au-ov') closeModal(); });
  $('#au-edit-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#ae-submit'); btn.disabled = true; $('#ae-err').textContent = '';
    const { error } = await sb.rpc('update_auction', {
      p_auction_id: a.id, p_title: $('#ae-title').value.trim(),
      p_category: $('#ae-cat').value, p_description: $('#ae-desc').value.trim(),
    });
    if (error) { $('#ae-err').textContent = error.message; btn.disabled = false; return; }
    closeModal();
    toast('บันทึกแล้ว');
    list.loaded = false;
    refreshDetail(a.id);
  });
}

/* ================= โปรไฟล์ ================= */

const prof = { tab: 'selling' };

async function showProfile(id) {
  stopDetail();
  const root = $('#profile-root');
  const mine = me();
  const targetId = id || (mine && mine.id);
  if (!targetId) {
    root.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-user-circle"></i><p>เข้าสู่ระบบเพื่อดูโปรไฟล์ของคุณ</p>
      <button type="button" class="btn primary" id="pf-login">เข้าสู่ระบบด้วย Gmail</button></div>`;
    $('#pf-login').addEventListener('click', () => window.openAuthModal('login'));
    return;
  }
  root.innerHTML = '<div class="skel" style="height:260px"></div>';
  const isMe = !!(mine && mine.id === targetId);
  const { data: p, error } = await sb.from('profiles').select('*').eq('id', targetId).maybeSingle();
  if (error || !p) { root.innerHTML = '<div class="empty">ไม่พบโปรไฟล์นี้</div>'; return; }

  const [{ data: selling }, { data: myBids }, { data: rating }, { data: won }, { data: listings }] = await Promise.all([
    sb.from('auctions').select(ROW_COLS).eq('seller_id', p.id).eq('cancelled', false).order('created_at', { ascending: false }).limit(100),
    isMe ? sb.from('auction_bids').select('auction_id').eq('bidder_id', p.id).limit(500) : Promise.resolve({ data: [] }),
    p.twb_code ? sb.from('seller_rating_summary').select('*').eq('seller_code', p.twb_code).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('auctions').select('id, ends_at').eq('leader_id', p.id).eq('cancelled', false).lte('ends_at', new Date().toISOString()),
    sb.from('listings').select('id, title, price, status, image_url, created_at').eq('seller_id', p.id).neq('status', 'removed').order('created_at', { ascending: false }).limit(100),
  ]);
  const sold = (selling || []).filter(a => isEnded(a) && a.bid_count > 0).length;
  let bidding = [];
  if (isMe && myBids && myBids.length) {
    const ids = [...new Set(myBids.map(b => b.auction_id))];
    const { data } = await sb.from('auctions').select(ROW_COLS).in('id', ids).order('ends_at', { ascending: true });
    bidding = data || [];
  }
  /* ยอดซื้อปีนี้ (เฉพาะโปรไฟล์ตัวเอง): รายการที่ปิดแล้วและเราเป็นผู้ชนะ ตั้งแต่ 1 ม.ค. ปีนี้ (เวลาในเครื่อง) */
  let spent = [];
  if (isMe) {
    const yearStart = new Date(new Date().getFullYear(), 0, 1).toISOString();
    const { data } = await sb.from('auctions')
      .select(`id, title, category, current_price, bid_count, ends_at, ${SELLER_SELECT}`)
      .eq('leader_id', p.id).eq('cancelled', false).gt('bid_count', 0)
      .gte('ends_at', yearStart).lte('ends_at', new Date().toISOString())
      .order('ends_at', { ascending: false }).limit(500);
    spent = data || [];
  }
  let reviews = [], myReview = null;
  const loadReviews = async () => {
    if (!p.twb_code) return;
    const [{ data }, { data: own }] = await Promise.all([
      sb.from('seller_reviews')
        .select('rating, comment, created_at, rater:profiles(id, display_name, username, avatar_url)')
        .eq('seller_code', p.twb_code).order('created_at', { ascending: false }).limit(30),
      mine && !isMe ? sb.from('seller_reviews').select('id, rating, comment')
        .eq('seller_code', p.twb_code).eq('rater_id', mine.id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    reviews = data || [];
    myReview = own || null;
  };
  await loadReviews();
  const fb = safeUrl(p.facebook_url);
  const scoreHTML = r => `<small>คะแนนผู้ขาย</small><b>${r ? Number(r.avg_rating).toFixed(1) : '-'}${r ? ' <span>★</span>' : ''}</b><small>${r ? `จาก ${r.review_count} รีวิว` : 'ยังไม่มีรีวิว'}</small>`;
  const stars = n => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
  const tabs = [['selling', 'ประมูลที่ลง'], ['listings', 'โพสต์ขาย']];
  if (isMe) tabs.push(['bidding', 'ที่ฉันบิด']);
  tabs.push(['reviews', 'รีวิวที่ได้รับ']);
  if (isMe) tabs.push(['spent', 'ปีนี้คุณซื้อด้วงไปแล้วกี่บาท']);
  if (!tabs.some(t => t[0] === prof.tab)) prof.tab = 'selling';

  const rowHTML = a => {
    let status;
    if (!isEnded(a)) status = `<span class="au-badge au-badge-live">ปิดใน <span data-ends="${esc(a.ends_at)}">${leftText(a.ends_at)}</span></span>`;
    else if (a.bid_count && a.leader_id === p.id) status = '<span class="au-badge au-badge-done">ชนะประมูล</span>';
    else if (a.bid_count) status = `<span class="au-badge au-badge-done">${a.seller_id === p.id ? 'ขายแล้ว' : 'มีผู้ชนะ'}</span>`;
    else status = '<span class="au-badge au-badge-off">ไม่มีคนบิด</span>';
    const lead = isMe && a.seller_id !== p.id && !isEnded(a)
      ? (a.leader_id === p.id ? ' · <b style="color:var(--leaf-deep)">คุณนำอยู่</b>' : ' · <b style="color:#c0392b">มีคนบิดสูงกว่า</b>') : '';
    return `<a class="pf-row" href="#auction/${a.id}"><span class="pf-row-ph">${photoHTML(a, 26)}</span>
      <span class="pf-row-mid"><b>${esc(a.title)}</b><small>${a.bid_count} บิด${lead}</small></span>
      <span class="pf-row-end"><b>${baht(a.current_price)}</b>${status}</span></a>`;
  };
  /* ฟอร์มให้ดาวผู้ขาย กติกาเดียวกับหน้ารหัสซื้อขาย (RLS ของ seller_reviews):
     สมาชิกที่ล็อกอินรีวิวได้คนละ 1 ครั้งต่อรหัส แก้ทีหลังได้ และรีวิวรหัสของตัวเองไม่ได้ */
  const starBtns = n => [1, 2, 3, 4, 5].map(i =>
    `<button type="button" class="pf-star${i <= n ? ' on' : ''}" data-n="${i}" aria-label="${i} ดาว" aria-pressed="${i === n}"><i class="ph-fill ph-star"></i></button>`).join('');
  const reviewFormHTML = () => {
    if (isMe || !p.twb_code || (mine && mine.twb_code === p.twb_code)) return '';
    if (!mine) return `<div class="login-prompt" style="margin-bottom:0">เข้าสู่ระบบสมาชิกก่อน เพื่อให้คะแนน/คอมเมนต์ผู้ขายรายนี้
      <br><button type="button" class="btn primary" id="pf-rv-login">เข้าสู่ระบบ</button></div>`;
    return `<form class="stats-form" id="pf-rv-form" data-rating="${myReview ? myReview.rating : 0}" style="margin-bottom:0">
      <label for="pf-rv-comment">${myReview ? 'แก้ไขคะแนนของคุณ' : 'ให้คะแนนผู้ขายรายนี้'}</label>
      <div class="pf-stars">${starBtns(myReview ? myReview.rating : 0)}</div>
      <textarea id="pf-rv-comment" rows="2" maxlength="1000" placeholder="เล่าประสบการณ์ซื้อขาย (ไม่บังคับ)">${esc(myReview ? myReview.comment : '')}</textarea>
      <div class="submit-row"><button type="submit" class="btn primary" style="flex:1;justify-content:center">${myReview ? 'บันทึกการแก้ไข' : 'ส่งรีวิว'}</button></div>
      ${myReview ? '<button type="button" class="mb-link sc-review-del" id="pf-rv-del">ลบรีวิวของฉัน</button>' : ''}
    </form>`;
  };
  /* สร้างเนื้อหาแท็บจากข้อมูลที่โหลดไว้แล้ว: สลับแท็บไม่ต้องโหลดหน้าใหม่ */
  const bodyFor = tab => {
    let tabBody = '';
    if (tab === 'selling') tabBody = (selling || []).length ? selling.map(rowHTML).join('') : '<p class="pf-none">ยังไม่มีรายการประมูล</p>';
    if (tab === 'listings') {
      const shown = (listings || []).filter(l => isMe || l.status !== 'sold'); /* ขายแล้วเห็นเฉพาะเจ้าของ จนกว่าระบบจะลบ */
      tabBody = shown.length ? shown.map(window.ldMarket.rowHTML).join('') : '<p class="pf-none">ยังไม่มีโพสต์ขาย</p>';
    }
    if (tab === 'bidding') tabBody = bidding.length ? bidding.map(rowHTML).join('') : '<p class="pf-none">ยังไม่ได้บิดรายการไหน</p>';
    if (tab === 'spent') {
      const total = spent.reduce((sum, a) => sum + Number(a.current_price || 0), 0);
      const year = new Date().toLocaleDateString(window.LD_LOCALE || 'th-TH', { year: 'numeric' });
      const dateOnly = iso => { try { return new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short' }); } catch { return ''; } };
      tabBody = `<div class="pf-spent-sum"><small>ปีนี้คุณซื้อด้วงไปแล้ว</small><b>${baht(total)}</b>
          <small>จากการชนะประมูล ${spent.length} รายการ ในปี ${esc(year)}</small></div>`
        + (spent.length ? spent.map((a, i) => `<a class="pf-row pf-spent-row" href="#auction/${a.id}">
          <span class="pf-spent-no">${i + 1}</span>
          <span class="pf-row-mid"><b>${esc(a.title)}</b><small>${dateOnly(a.ends_at)} · <span>ผู้ขาย</span> <span>${esc(nameOf(a.seller))}</span></small></span>
          <span class="pf-row-end"><b>${baht(a.current_price)}</b></span></a>`).join('')
        : '<p class="pf-none">ปีนี้ยังไม่ได้ชนะประมูลรายการไหน</p>');
    }
    if (tab === 'reviews') tabBody = reviewFormHTML() + (!p.twb_code ? '<p class="pf-none">ยังไม่ได้ผูกรหัส TWB จึงยังไม่มีรีวิวผู้ขาย</p>'
      : reviews.length ? reviews.map(r => `
        <div class="sc-review"><div class="sc-review-head"><span class="sc-review-avatar">${avatarHTML(r.rater)}</span>
          <div class="sc-review-who"><b>${profLink(r.rater)}</b><span style="color:#9a6f00">${stars(r.rating)}</span></div>
          <span class="sc-review-date">${fmtDate(r.created_at)}</span></div>
          ${r.comment ? `<p class="sc-review-comment">${esc(r.comment)}</p>` : ''}</div>`).join('')
      : '<p class="pf-none">ยังไม่มีรีวิว</p>');
    return tabBody;
  };

  let twbBox = '';
  if (isMe && !p.twb_code) {
    twbBox = p.twb_requested
      ? `<div class="pf-twb-box"><i class="ph-fill ph-hourglass-medium"></i><span>ส่งคำขอผูกรหัส <b>${esc(p.twb_requested)}</b> แล้ว รอแอดมินอนุมัติ</span></div>`
      : `<section class="pf-link" aria-labelledby="pf-link-h">
          <h2 id="pf-link-h"><i class="ph-fill ph-seal-check"></i>บัญชีนี้ยังไม่ผูกรหัส TWB</h2>
          <p class="pf-link-sub">ผูกรหัสแล้วได้อะไรบ้าง</p>
          <ul>
            <li><i class="ph-fill ph-gavel"></i><span><b>โพสต์ขายและลงประมูลด้วงได้</b><small>เฉพาะบัญชีที่ผูกรหัสแล้วเท่านั้น</small></span></li>
            <li><i class="ph-fill ph-seal-check"></i><span><b>มีป้ายยืนยันข้างชื่อ</b><small>ผู้ซื้อเห็นในโปรไฟล์และกระทู้</small></span></li>
            <li><i class="ph-fill ph-star"></i><span><b>โชว์ดาวและรีวิวผู้ขาย</b><small>สะสมความน่าเชื่อถือไว้ในโปรไฟล์</small></span></li>
          </ul>
          <form id="pf-twb-form">
            <label>รหัส TWB<input id="pf-twb" placeholder="TWB123" maxlength="24" autocomplete="off" required></label>
            <label>เบอร์ที่ใช้สมัครรหัส<input id="pf-twb-phone" type="tel" inputmode="numeric" placeholder="0812345678" maxlength="15" required></label>
            <button type="submit" class="btn primary">ขอผูกรหัส</button>
          </form>
          <p class="pf-link-foot"><span>เบอร์โทรเห็นเฉพาะแอดมิน ใช้เช็คว่าเป็นเจ้าของรหัสจริง</span>
            <a href="${window.SELLER_API_URL}?page=register" target="_blank" rel="noopener">ยังไม่มีรหัส? สมัครที่นี่</a></p></section>`;
  }

  const fromAdmin = !isMe && !!window.ldFromAdmin && window.ldFromAdmin(p.id);
  /* แอดมินเห็นสถานะผูกรหัสของสมาชิกทุกคน (คนอื่นเห็นแค่ป้ายของคนที่ผูกแล้ว) */
  const staffTwb = !isMe && !p.twb_code && mine && ['admin', 'moderator'].includes(mine.role)
    ? (p.twb_requested
      ? `<span class="ad-st pending"><i class="ph-fill ph-hourglass-medium"></i><span>รออนุมัติ</span> ${esc(p.twb_requested)}</span>`
      : '<span class="ad-st">ยังไม่ผูกรหัส</span>') : '';
  root.innerHTML = `
    ${isMe ? '' : '<button type="button" class="mb-back" id="pf-back"><i class="ph ph-arrow-left"></i>' + (fromAdmin ? 'กลับไปแผงควบคุม' : 'ย้อนกลับ') + '</button>'}
    <section class="pf-card">
      <div class="pf-cover"></div>
      <div class="pf-main">
        <div class="pf-avatar">${avatarHTML(p)}</div>
        <div class="pf-id">
          <div class="pf-name"><h1>${esc(nameOf(p))}</h1>
            ${p.twb_code ? `<span class="pf-twb"><i class="ph-fill ph-seal-check"></i>${esc(p.twb_code)} ยืนยันแล้ว</span>` : staffTwb}
            ${isMe && !p.twb_code && !p.twb_requested ? '<button type="button" class="pf-nolink" id="pf-nolink"><i class="ph-fill ph-warning-circle"></i>ยังไม่ผูกรหัส TWB</button>' : ''}</div>
          <div class="pf-meta">${[p.page_name && esc(p.page_name), p.province && esc(p.province),
            fb && `<a href="${esc(fb)}" target="_blank" rel="noopener"><i class="ph-fill ph-facebook-logo"></i> Facebook</a>`,
            p.line_id && `Line: ${esc(p.line_id)}`].filter(Boolean).join(' · ')}</div>
          ${p.bio ? `<p class="pf-bio">${esc(p.bio)}</p>` : ''}
        </div>
        <div class="pf-btns">
          ${isMe ? '<button type="button" class="btn ghost" id="pf-edit">แก้ไขโปรไฟล์</button>' : ''}
          <button type="button" class="btn primary" id="pf-share"><i class="ph ph-link"></i>แชร์โปรไฟล์</button>
        </div>
        ${isMe ? `<div class="pm-actions pf-acc">
          ${['admin', 'moderator'].includes(mine.role) ? '<button type="button" class="pm-act" id="pf-admin"><i class="ph-fill ph-shield-check"></i>แผงควบคุมผู้ดูแล</button><button type="button" class="pm-act" id="pf-suspects"><i class="ph-fill ph-user-focus"></i>ผู้ที่น่าสงสัย</button>' : ''}
          <button type="button" class="pm-act danger" id="pf-logout"><i class="ph ph-sign-out"></i>ออกจากระบบ</button>
        </div>` : ''}
      </div>
    </section>
    ${twbBox}
    ${isMe ? '' : '<div id="pf-mod"></div>'}
    ${isMe && ['admin', 'moderator'].includes(mine.role) ? '<section class="pf-usage" id="pf-usage"></section>' : ''}
    <div class="pf-stats">
      <div class="dark" id="pf-score">${scoreHTML(rating)}</div>
      <div><small>ลงประมูล</small><b>${(selling || []).length}</b><small>เปิดอยู่ ${(selling || []).filter(a => !isEnded(a)).length}</small></div>
      <div><small>ขายสำเร็จ</small><b>${sold}</b><small>ครั้ง</small></div>
      <div><small>ชนะประมูล</small><b>${(won || []).length}</b><small>ครั้ง</small></div>
    </div>
    <div class="pf-tabs" role="tablist">${tabs.map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${prof.tab === k}" class="pf-tab${prof.tab === k ? ' on' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="pf-list">${bodyFor(prof.tab)}</div>`;

  root.querySelectorAll('.pf-tab').forEach(b => b.addEventListener('click', () => {
    if (prof.tab === b.dataset.t) return;
    prof.tab = b.dataset.t;
    root.querySelectorAll('.pf-tab').forEach(t => {
      const on = t === b;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
    });
    root.querySelector('.pf-list').innerHTML = bodyFor(prof.tab);
  }));
  /* รีวิว: แท็บถูกวาดใหม่ได้ตลอด จึงดัก event ที่ตัวกล่องรายการ */
  const listEl = root.querySelector('.pf-list');
  const refreshReviews = async () => {
    const [, { data: r }] = await Promise.all([loadReviews(),
      sb.from('seller_rating_summary').select('*').eq('seller_code', p.twb_code).maybeSingle()]);
    if (!listEl.isConnected) return;
    $('#pf-score').innerHTML = scoreHTML(r);
    if (prof.tab === 'reviews') listEl.innerHTML = bodyFor('reviews');
  };
  listEl.addEventListener('click', async e => {
    const star = e.target.closest('.pf-star');
    if (star) {
      const n = Number(star.dataset.n);
      star.closest('form').dataset.rating = n;
      listEl.querySelectorAll('.pf-star').forEach(b => {
        b.classList.toggle('on', Number(b.dataset.n) <= n);
        b.setAttribute('aria-pressed', String(Number(b.dataset.n) === n));
      });
      return;
    }
    if (e.target.closest('#pf-rv-login')) { window.openAuthModal('login'); return; }
    if (e.target.closest('#pf-rv-del')) {
      const ok = await window.ldConfirm({ title: 'ลบรีวิวของฉัน?', message: 'ลบแล้วไม่สามารถกู้คืนได้', danger: true, confirmLabel: 'ลบรีวิว' });
      if (!ok || !myReview) return;
      const { error: err } = await sb.from('seller_reviews').delete().eq('id', myReview.id);
      if (err) { toast('ลบไม่สำเร็จ: ' + err.message); return; }
      toast('ลบรีวิวแล้ว');
      refreshReviews();
    }
  });
  listEl.addEventListener('submit', async e => {
    if (e.target.id !== 'pf-rv-form') return;
    e.preventDefault();
    const n = Number(e.target.dataset.rating);
    if (!n) { toast('เลือกจำนวนดาวก่อนครับ'); return; }
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
    const { error: err } = await sb.from('seller_reviews').upsert({
      seller_code: p.twb_code, seller_name: nameOf(p), rater_id: mine.id,
      rating: n, comment: $('#pf-rv-comment').value.trim(), updated_at: new Date().toISOString(),
    }, { onConflict: 'seller_code,rater_id' });
    if (err) { toast('บันทึกไม่สำเร็จ: ' + err.message); btn.disabled = false; return; }
    toast(myReview ? 'แก้ไขรีวิวแล้ว' : 'ขอบคุณสำหรับรีวิว!');
    refreshReviews();
  });
  const back = $('#pf-back');
  if (back) back.addEventListener('click', () => {
    if (history.length > 1) history.back(); else window.go('auction');
    if (fromAdmin) window.ldOpenAdmin();
  });
  const edit = $('#pf-edit'); if (edit) edit.addEventListener('click', () => window.openProfileModal());
  const out = $('#pf-logout'); if (out) out.addEventListener('click', () => window.ldLogout && window.ldLogout());
  const adm = $('#pf-admin'); if (adm) adm.addEventListener('click', () => window.ldOpenAdmin && window.ldOpenAdmin());
  const sus = $('#pf-suspects'); if (sus) sus.addEventListener('click', () => window.go('suspects'));
  const mod = $('#pf-mod'); if (mod && window.ldModBox) window.ldModBox(mod, p);
  const usage = $('#pf-usage'); if (usage && window.ldUsageCard) window.ldUsageCard(usage);
  $('#pf-share').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#profile/${p.id}`;
    try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์โปรไฟล์แล้ว'); }
    catch { window.prompt('คัดลอกลิงก์นี้', url); }
  });
  /* บนมือถือการ์ดผูกรหัสอยู่ใต้จอ กดป้ายข้างชื่อแล้วเลื่อนไปที่ช่องกรอก */
  const nl = $('#pf-nolink'); if (nl) nl.addEventListener('click', () => {
    root.querySelector('.pf-link').scrollIntoView({ block: 'center' });
    $('#pf-twb').focus({ preventScroll: true });
  });
  const tf = $('#pf-twb-form');
  if (tf) tf.addEventListener('submit', async e => {
    e.preventDefault();
    /* เก็บรหัสแบบมาตรฐาน: TWB0123 → TWB123 (เลขอย่างน้อย 3 หลัก ไม่มี 0 นำหน้าเกินนั้น) */
    const raw = $('#pf-twb').value.toUpperCase().trim();
    const m = raw.match(/^([A-Z]+)[-\s]*0*(\d+)$/);
    const code = m ? m[1] + m[2].padStart(3, '0') : raw;
    const { error: err } = await sb.rpc('request_twb_code', { code, phone: $('#pf-twb-phone').value });
    if (err) { toast(err.message); return; }
    toast('ส่งคำขอแล้ว รอแอดมินอนุมัติ');
    await window.refreshSession();
    showProfile(id);
  });
}

/* แท็บตลาด (js/market.js) ใช้ชิ้นส่วนเดียวกับหน้าประมูล */
window.ldAu = { CATEGORIES, MAX_PHOTOS, esc, baht, nameOf, photoHTML, galleryHTML, bindGallery,
  avatarHTML, contactHTML, needTwbModal, photoPicker, uploadPhotos, closeModal, fmtDate, markSeen, expireList };

/* ================= เชื่อมกับแท็บ ================= */

let current = { tab: null, arg: null };
window.addEventListener('tab-shown', e => {
  current = e.detail;
  if (current.tab === 'auction') { current.arg ? showDetail(current.arg) : showList(); }
  else if (current.tab === 'profile') showProfile(current.arg);
  else stopDetail();
});
/* ล็อกอิน/ออก หรือแก้โปรไฟล์แล้ว วาดหน้าที่เปิดอยู่ใหม่ (ปุ่มบิด, สถานะ TWB) */
window.addEventListener('profile-updated', () => {
  if (current.tab === 'profile' && !current.arg) showProfile(null);
  else if (current.tab === 'auction' && current.arg) refreshDetail(current.arg);
  else if (current.tab === 'auction') showList();
});

})();
