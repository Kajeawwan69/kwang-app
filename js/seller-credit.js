/* รหัสซื้อขาย — เครดิตผู้ขาย (ดาว 1-5 + คอมเมนต์)
   รายชื่อผู้ขาย (TWB001...) ดึงสดจาก Google Script เดิมของผู้บ่าวขายด้วง ไม่เก็บซ้ำใน Supabase
   รีวิว (ดาว/คอมเมนต์) เก็บใน Supabase ผูกกับ seller_code — ต้อง login เป็นสมาชิกเว็บก่อนให้คะแนนได้ */
(() => {
'use strict';

/* วางลิงก์ Web App ที่ deploy จาก Google Script (…/exec) ตรงนี้ */
const SELLER_API_URL = 'https://script.google.com/macros/s/AKfycbwuZ4G0lXDyU2rkUBfjJgU9krwIm4cuO2iMj-FVId7SRtTAn-4ubEQp6cV__rXjMPUT/exec';
window.SELLER_API_URL = SELLER_API_URL; /* แผงแอดมินใช้เช็คคำขอผูกรหัส */

const sb = window.sb;
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = iso => {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }); }
  catch { return iso; }
};

function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

function confirmDialog({ title, message, confirmLabel = 'ยืนยัน', danger = false }) {
  return new Promise(resolve => {
    const slot = $('#modal-slot');
    slot.innerHTML = `
    <div class="modal-overlay" id="sc-confirm-overlay">
      <div class="modal">
        <button type="button" class="close" id="sc-confirm-close">&times;</button>
        <h3>${esc(title)}</h3>
        <p class="sub">${esc(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" id="sc-confirm-cancel" style="flex:1">ยกเลิก</button>
          <button type="button" class="btn ${danger ? '' : 'primary'}" id="sc-confirm-ok" style="flex:1${danger ? ';background:#d13a4a;color:#fff' : ''}">${esc(confirmLabel)}</button>
        </div>
      </div>
    </div>`;
    const close = ok => { slot.innerHTML = ''; resolve(ok); };
    $('#sc-confirm-close').addEventListener('click', () => close(false));
    $('#sc-confirm-overlay').addEventListener('click', e => { if (e.target.id === 'sc-confirm-overlay') close(false); });
    $('#sc-confirm-cancel').addEventListener('click', () => close(false));
    $('#sc-confirm-ok').addEventListener('click', () => close(true));
  });
}

function starsHTML(rating, size) {
  const r = Math.round(rating || 0);
  let html = '';
  for (let i = 1; i <= 5; i++) {
    html += `<i class="ph-fill ph-star" style="font-size:${size}px;color:${i <= r ? 'var(--gold)' : 'var(--border)'}"></i>`;
  }
  return html;
}

const state = { sellers: null, loadError: null, query: '' };

async function fetchSellers() {
  if (state.sellers) return state.sellers;
  try {
    const res = await fetch(`${SELLER_API_URL}?page=api&action=approvedSellers`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.message || 'โหลดรายชื่อผู้ขายไม่สำเร็จ');
    state.sellers = json.items || [];
  } catch (err) {
    state.loadError = err.message || 'เชื่อมต่อระบบรหัสสมาชิกไม่สำเร็จ ลองใหม่อีกครั้ง';
    state.sellers = [];
  }
  return state.sellers;
}

async function fetchRatingMap() {
  const { data, error } = await sb.from('seller_rating_summary').select('*');
  if (error || !data) return {};
  const map = {};
  data.forEach(r => { map[r.seller_code] = r; });
  return map;
}

async function fetchMyStatus(phone) {
  const res = await fetch(`${SELLER_API_URL}?page=api&action=myStatus&phone=${encodeURIComponent(phone)}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.message || 'ตรวจสอบสถานะไม่สำเร็จ');
  return json.items || [];
}

function statusCardHTML(r) {
  let badgeCls = 'sc-status-pending', badgeLabel = 'รอตรวจสอบ', extra = '';
  if (r.status === 'ลงระบบแล้ว') {
    badgeCls = 'sc-status-approved'; badgeLabel = 'ลงระบบแล้ว';
    extra = `<div class="sc-status-extra">รหัสสมาชิก: <b>${esc(r.memberCode || '-')}</b></div>`;
  } else if (r.status === 'ปฏิเสธ') {
    badgeCls = 'sc-status-rejected'; badgeLabel = 'ปฏิเสธ';
    if (r.reason) extra = `<div class="sc-status-extra sc-status-reason">เหตุผล: ${esc(r.reason)}</div>`;
  }
  return `
    <div class="sc-status-card">
      <div class="sc-status-top">
        <b>${esc(r.name || '-')}</b>
        <span class="sc-status-badge ${badgeCls}">${badgeLabel}</span>
      </div>
      <span class="sc-status-time">${esc(r.timestamp || '')}</span>
      ${extra}
    </div>`;
}

async function fetchReviews(code) {
  const { data, error } = await sb
    .from('seller_reviews')
    .select('id, rater_id, rating, comment, created_at, rater:profiles(display_name, username, avatar_url)')
    .eq('seller_code', code)
    .order('created_at', { ascending: false });
  if (error) { console.error(error); return []; }
  return data || [];
}

function reviewCardHTML(r, myId) {
  const name = esc(r.rater?.display_name || r.rater?.username || 'สมาชิก');
  const avatar = r.rater?.avatar_url
    ? `<img src="${esc(r.rater.avatar_url)}" alt="">`
    : `<i class="ph-fill ph-user-circle"></i>`;
  const mine = myId && r.rater_id === myId;
  return `
    <div class="sc-review" data-id="${r.id}">
      <div class="sc-review-head">
        <span class="sc-review-avatar">${avatar}</span>
        <div class="sc-review-who">
          <b>${name}${mine ? ' <span class="mb-pill mb-pill-outline">คุณ</span>' : ''}</b>
          <span class="sc-review-stars">${starsHTML(r.rating, 13)}</span>
        </div>
        <span class="sc-review-date">${fmtDate(r.created_at)}</span>
      </div>
      ${r.comment ? `<p class="sc-review-comment">${esc(r.comment)}</p>` : ''}
      ${mine ? `<button type="button" class="mb-link sc-review-del" data-id="${r.id}">ลบรีวิวของฉัน</button>` : ''}
    </div>`;
}

function sellerCardHTML(s, ratingMap, i = 0) {
  const rt = ratingMap[s.code];
  return `
    <div class="sc-card ld-stagger" data-code="${esc(s.code)}" role="button" tabindex="0" style="animation-delay:${Math.min(i, 8) * 40}ms">
      <div class="sc-card-top">
        <span class="mb-pill mb-stg-adult">${esc(s.code)}</span>
        ${rt ? `<span class="sc-card-count">${rt.review_count} รีวิว</span>` : '<span class="sc-card-count">ยังไม่มีรีวิว</span>'}
      </div>
      <b class="sc-card-name">${esc(s.name || '-')}</b>
      ${s.facebook ? `<small class="sc-card-fb"><i class="ph-fill ph-facebook-logo"></i>${esc(s.facebook)}</small>` : ''}
      <div class="sc-card-stars">${starsHTML(rt ? rt.avg_rating : 0, 15)}${rt ? `<b class="sc-card-avg">${rt.avg_rating}</b>` : ''}</div>
    </div>`;
}

async function renderList(root) {
  root.innerHTML = `<div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>`;
  const [sellers, ratingMap] = await Promise.all([fetchSellers(), fetchRatingMap()]);

  if (state.loadError) {
    root.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-plug"></i><p>${esc(state.loadError)}</p></div>`;
    return;
  }

  const draw = () => {
    const q = state.query.trim().toLowerCase();
    const list = sellers.filter(s => !q || [s.name, s.code, s.facebook].join(' ').toLowerCase().includes(q));
    $('#sc-list-body').innerHTML = list.length === 0
      ? `<div class="mb-empty"><i class="ph-fill ph-magnifying-glass"></i><p>ไม่พบรหัสสมาชิกที่ค้นหา</p></div>`
      : `<div class="sc-cards">${list.map((s, i) => sellerCardHTML(s, ratingMap, i)).join('')}</div>`;
    root.querySelectorAll('.sc-card').forEach(el =>
      el.addEventListener('click', () => renderDetail(root, el.dataset.code)));
  };

  root.innerHTML = `
    <div class="sc-intro">
      <i class="ph-fill ph-shield-check"></i>
      <div>
        <p>ตรวจสอบรหัสสมาชิกผู้ขาย (TWB...) ก่อนซื้อขาย และช่วยกันให้คะแนน/คอมเมนต์ตามประสบการณ์จริง เพื่อความปลอดภัยของทุกคนในกลุ่ม</p>
        <div class="sc-intro-actions">
          <a class="btn primary sc-apply-btn" href="${SELLER_API_URL}?page=register" target="_blank" rel="noopener"><i class="ph-fill ph-identification-badge"></i>สมัครรหัสสมาชิก</a>
          <button type="button" class="btn ghost sc-apply-btn" id="sc-status-toggle"><i class="ph-fill ph-magnifying-glass"></i>เช็คสถานะการสมัครของฉัน</button>
        </div>
      </div>
    </div>
    <div class="sc-status-box" id="sc-status-box" style="display:none">
      <div class="sc-status-form">
        <input type="tel" class="stats-search" id="sc-status-phone" placeholder="เบอร์โทรที่ใช้สมัคร">
        <button type="button" class="btn primary" id="sc-status-check">ตรวจสอบ</button>
      </div>
      <div id="sc-status-result"></div>
    </div>
    <input type="search" class="stats-search" id="sc-search" placeholder="ค้นหาชื่อ / เฟซบุ๊ก / รหัสสมาชิก...">
    <div id="sc-list-body"></div>`;

  draw();
  $('#sc-search').addEventListener('input', e => { state.query = e.target.value; draw(); });

  $('#sc-status-toggle').addEventListener('click', () => {
    const box = $('#sc-status-box');
    const open = box.style.display === 'none';
    box.style.display = open ? '' : 'none';
    if (open) $('#sc-status-phone').focus();
  });

  const checkStatus = async () => {
    const phone = $('#sc-status-phone').value.trim();
    const resultEl = $('#sc-status-result');
    if (!phone) { toast('กรอกเบอร์โทรที่ใช้สมัครก่อนครับ'); return; }
    resultEl.innerHTML = `<div class="loading">กำลังตรวจสอบ...</div>`;
    try {
      const items = await fetchMyStatus(phone);
      resultEl.innerHTML = items.length === 0
        ? `<div class="mb-empty"><i class="ph-fill ph-magnifying-glass"></i><p>ไม่พบคำขอสมัครของเบอร์นี้</p></div>`
        : items.map(statusCardHTML).join('');
    } catch (err) {
      resultEl.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-plug"></i><p>${esc(err.message)}</p></div>`;
    }
  };
  $('#sc-status-check').addEventListener('click', checkStatus);
  $('#sc-status-phone').addEventListener('keydown', e => { if (e.key === 'Enter') checkStatus(); });
}

async function renderDetail(root, code) {
  root.innerHTML = `<div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>`;
  const sellers = await fetchSellers();
  const seller = sellers.find(s => s.code === code);
  if (!seller) { root.innerHTML = '<div class="empty">ไม่พบผู้ขายรายนี้</div>'; return; }

  const [ratingMap, reviews] = await Promise.all([fetchRatingMap(), fetchReviews(code)]);
  const rt = ratingMap[code];
  const profile = window.getCurrentProfile && window.getCurrentProfile();
  const myReview = profile ? reviews.find(r => r.rater_id === profile.id) : null;

  root.innerHTML = `
    <button type="button" class="mb-back" id="sc-back"><i class="ph-fill ph-arrow-left"></i>กลับ</button>
    <div class="mb-detail-head">
      <div class="mb-thumb big"><i class="ph-fill ph-user-circle"></i></div>
      <div>
        <h2>${esc(seller.name || '-')}</h2>
        <p class="mb-sub">${esc(seller.code)}${seller.facebook ? ` · ${esc(seller.facebook)}` : ''}</p>
        <div class="sc-detail-stars">${starsHTML(rt ? rt.avg_rating : 0, 18)}
          ${rt ? `<b>${rt.avg_rating}</b><span class="mb-sub" style="margin:0">(${rt.review_count} รีวิว)</span>` : '<span class="mb-sub" style="margin:0">ยังไม่มีคนให้คะแนน</span>'}
        </div>
      </div>
    </div>

    <div id="sc-form-slot"></div>

    <h3 class="mb-tl-head">รีวิวจากสมาชิก (${reviews.length})</h3>
    <div id="sc-reviews">
      ${reviews.length === 0
        ? '<p class="mb-note-line">ยังไม่มีคนให้คะแนนผู้ขายรายนี้ เป็นคนแรกได้เลยครับ</p>'
        : reviews.map(r => reviewCardHTML(r, profile?.id)).join('')}
    </div>`;

  $('#sc-back').addEventListener('click', () => renderList(root));
  renderForm($('#sc-form-slot'), seller, profile, myReview);

  root.querySelectorAll('.sc-review-del').forEach(btn => btn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'ลบรีวิวของฉัน?', message: 'ลบแล้วไม่สามารถกู้คืนได้', danger: true, confirmLabel: 'ลบรีวิว' });
    if (!ok) return;
    const { error } = await sb.from('seller_reviews').delete().eq('id', btn.dataset.id);
    if (error) { toast('ลบไม่สำเร็จ: ' + error.message); return; }
    toast('ลบรีวิวแล้ว');
    renderDetail(root, code);
  }));
}

function renderForm(slot, seller, profile, myReview) {
  if (!profile) {
    slot.innerHTML = `
      <div class="login-prompt">
        เข้าสู่ระบบสมาชิกก่อน เพื่อให้คะแนน/คอมเมนต์ผู้ขายรายนี้
        <br><button type="button" class="btn primary" id="sc-login">เข้าสู่ระบบ</button>
      </div>`;
    $('#sc-login').addEventListener('click', () => window.openAuthModal && window.openAuthModal('login'));
    return;
  }

  let rating = myReview ? myReview.rating : 0;
  const pickerHTML = () => Array.from({ length: 5 }, (_, i) => {
    const n = i + 1;
    return `<i class="ph-fill ph-star sc-pick-star" data-n="${n}" style="color:${n <= rating ? 'var(--gold)' : 'var(--border)'}"></i>`;
  }).join('');

  slot.innerHTML = `
    <div class="stats-form">
      <label>${myReview ? 'แก้ไขคะแนนของคุณ' : 'ให้คะแนนผู้ขายรายนี้'}</label>
      <div class="sc-picker" id="sc-picker">${pickerHTML()}</div>
      <div class="field" style="margin-top:10px">
        <textarea id="sc-comment" rows="2" placeholder="เล่าประสบการณ์ซื้อขาย (ไม่บังคับ)">${myReview ? esc(myReview.comment) : ''}</textarea>
      </div>
      <div class="submit-row">
        <button type="button" class="btn primary" id="sc-submit" style="flex:1">${myReview ? 'บันทึกการแก้ไข' : 'ส่งรีวิว'}</button>
      </div>
    </div>`;

  const drawPicker = () => slot.querySelectorAll('.sc-pick-star').forEach(el =>
    el.style.color = Number(el.dataset.n) <= rating ? 'var(--gold)' : 'var(--border)');
  slot.querySelectorAll('.sc-pick-star').forEach(el =>
    el.addEventListener('click', () => { rating = Number(el.dataset.n); drawPicker(); }));

  $('#sc-submit').addEventListener('click', async () => {
    if (!rating) { toast('เลือกจำนวนดาวก่อนครับ'); return; }
    const comment = $('#sc-comment').value.trim();
    const { error } = await sb.from('seller_reviews').upsert({
      seller_code: seller.code,
      seller_name: seller.name || '',
      rater_id: profile.id,
      rating, comment,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'seller_code,rater_id' });
    if (error) { toast('บันทึกไม่สำเร็จ: ' + error.message); return; }
    toast(myReview ? 'แก้ไขรีวิวแล้ว' : 'ขอบคุณสำหรับรีวิว!');
    renderDetail(document.getElementById('credit-root'), seller.code);
  });
}

async function go() {
  const root = $('#credit-root');
  if (root) await renderList(root);
}

/* รีโหลดทุกครั้งที่เปิดแท็บนี้ กันข้อมูลค้าง */
window.addEventListener('tab-shown', e => { if (e.detail.tab === 'credit') go(); });

})();
