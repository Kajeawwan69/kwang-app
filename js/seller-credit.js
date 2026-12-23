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
  try { return new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: '2-digit' }); }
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

window.ldConfirm = confirmDialog; /* หน้าโปรไฟล์ (auctions.js) ใช้ร่วม */

function starsHTML(rating, size) {
  const r = Math.round(rating || 0);
  let html = '';
  for (let i = 1; i <= 5; i++) {
    html += `<i class="ph-fill ph-star" style="font-size:${size}px;color:${i <= r ? 'var(--gold)' : 'var(--border)'}"></i>`;
  }
  return html;
}

const state = { sellers: null, loadError: null, query: '' };

/* Google Script ตอบช้าหรือหลุดเป็นครั้งคราว (Safari ขึ้นว่า "Load failed") จึงลองใหม่ให้เองก่อนแจ้งผู้ใช้ */
async function sellerApi(params, tries = 3) {
  for (let n = 1; ; n++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(`${SELLER_API_URL}?page=api&${params}`, { signal: ctl.signal });
      return await res.json();
    } catch {
      if (n >= tries) throw new Error('เชื่อมต่อระบบรหัสสมาชิกไม่สำเร็จ ลองใหม่อีกครั้ง');
    } finally {
      clearTimeout(timer);
    }
    await new Promise(r => setTimeout(r, n * 800));
  }
}
window.ldSellerApi = sellerApi; /* แผงแอดมิน (community.js) ใช้ร่วม */

async function fetchSellers() {
  if (state.sellers) return state.sellers;
  state.loadError = null;
  try {
    const json = await sellerApi('action=approvedSellers');
    if (!json.ok) throw new Error(json.message || 'โหลดรายชื่อผู้ขายไม่สำเร็จ');
    state.sellers = json.items || [];
  } catch (err) {
    state.loadError = err.message;
    return []; /* ไม่จำผลที่โหลดไม่สำเร็จ เข้าหน้านี้ใหม่หรือกดลองใหม่จะโหลดอีกครั้ง */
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

/* ในชีตบางคนกรอกเบอร์แบบมีขีด/เว้นวรรค (062-4526867) แต่ระบบสมัครเทียบเบอร์แบบตรงตัว
   เลยลองค้นทุกรูปแบบที่พบบ่อยพร้อมกัน แล้วรวมผลโดยตัดตัวซ้ำ */
function phoneVariants(phone) {
  const raw = String(phone || '').trim();
  const d = raw.replace(/\D/g, '');
  const out = new Set([raw, d]);
  if (/^0\d{9}$/.test(d)) {
    out.add(`${d.slice(0, 3)}-${d.slice(3)}`);
    out.add(`${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`);
    out.add(`${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`);
    out.add(d.slice(1)); /* Google Sheet อาจตัด 0 หน้าเบอร์ทิ้งถ้าช่องเป็นตัวเลข */
  } else if (/^0\d{8}$/.test(d)) {
    out.add(`${d.slice(0, 2)}-${d.slice(2)}`);
    out.add(`${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`);
    out.add(d.slice(1));
  }
  return [...out].filter(Boolean);
}
async function fetchMyStatus(phone) {
  const results = await Promise.all(phoneVariants(phone).map(v =>
    sellerApi(`action=myStatus&phone=${encodeURIComponent(v)}`, 2).catch(() => null)));
  const ok = results.filter(j => j && j.ok);
  if (!ok.length) throw new Error((results.find(j => j && j.message) || {}).message || 'ตรวจสอบสถานะไม่สำเร็จ');
  const seen = new Set();
  return ok.flatMap(j => j.items || []).filter(i => {
    const k = [i.timestamp, i.name, i.memberCode, i.status].join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
window.fetchSheetStatus = fetchMyStatus; /* แผงแอดมินใช้เช็คคำขอผูกรหัส */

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
          <b>${r.rater_id ? `<a href="#profile/${esc(r.rater_id)}">${name}</a>` : name}${mine ? ' <span class="mb-pill mb-pill-outline">คุณ</span>' : ''}</b>
          <span class="sc-review-stars">${starsHTML(r.rating, 13)}</span>
        </div>
        <span class="sc-review-date">${fmtDate(r.created_at)}</span>
      </div>
      ${r.comment ? `<p class="sc-review-comment">${esc(r.comment)}</p>` : ''}
      ${mine ? `<button type="button" class="mb-link sc-review-del" data-id="${r.id}">ลบรีวิวของฉัน</button>` : ''}
    </div>`;
}

/* ไม่โชว์รหัสของคนอื่นให้เห็นทั้งหมด กันคนเอารหัสไปแอบอ้าง:
   ค้นด้วยรหัสเต็ม = เห็นรหัส / ค้นด้วยชื่อหรือเฟซบุ๊ก = รหัสถูกซ่อน */
const normCode = c => {
  const m = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^(TWB)?0*(\d+)$/);
  return m ? 'TWB' + m[2] : null;
};
const maskCode = c => String(c || '').slice(0, 3) + '•••';

/* บัญชีเว็บที่แอดมินผูกรหัสให้แล้ว: โชว์ชื่อผู้ใช้กับเพจที่เขากรอกตอนสมัคร (เฉพาะตอนค้นด้วยรหัส) */
let linkedCache = null;
async function linkedAccounts() {
  if (!linkedCache) {
    linkedCache = sb.from('profiles').select('id, display_name, username, avatar_url, page_name, facebook_url, line_id, twb_code')
      .not('twb_code', 'is', null)
      .then(({ data }) => {
        const map = Object.fromEntries((data || []).map(p => [normCode(p.twb_code) || p.twb_code, p]));
        Object.defineProperty(map, '_all', { value: data || [] }); /* TWBADMIN ใช้ร่วมกันได้หลายบัญชี */
        return map;
      })
      .catch(() => ({}));
  }
  return linkedCache;
}
function linkedHTML(p, big = false) {
  if (!p) return big ? '<div class="sc-linked none"><i class="ph ph-link-break"></i>รหัสนี้ยังไม่ได้ผูกกับบัญชีบนเว็บ</div>' : '';
  const fb = /^https:\/\//i.test(p.facebook_url || '') ? p.facebook_url : '';
  return `
    <div class="sc-linked">
      <i class="ph-fill ph-seal-check"></i>
      <span>ผูกกับบัญชีเว็บ: <a href="#profile/${esc(p.id)}"><b>${esc(p.display_name || p.username || 'สมาชิก')}</b></a>
        ${p.page_name ? `<br>เพจ: <b>${esc(p.page_name)}</b>` : ''}
        ${big && fb ? ` · <a href="${esc(fb)}" target="_blank" rel="noopener">Facebook</a>` : ''}
        ${big && p.line_id ? ` · Line: ${esc(p.line_id)}` : ''}</span>
    </div>`;
}

/* หัวข้อ "รหัสที่ยืนยันตัวตนแล้ว": รหัสที่แอดมินผูกกับบัญชีเว็บแล้ว เจ้าของยืนยันตัวแล้ว จึงโชว์ได้ */
function verifiedHTML(linked, ratingMap) {
  const list = (linked._all || Object.values(linked)).map(p => [normCode(p.twb_code) || p.twb_code, p])
    .sort((a, b) => (parseInt(a[0].slice(3)) || 0) - (parseInt(b[0].slice(3)) || 0));
  if (!list.length) return '';
  return `
    <h3 class="mb-tl-head sc-verified-head"><i class="ph-fill ph-seal-check"></i>รหัสที่ยืนยันตัวตนแล้ว (${list.length})</h3>
    <p class="sc-verified-sub">เจ้าของรหัสเหล่านี้ผูกบัญชีบนเว็บและผ่านการตรวจสอบจากแอดมินแล้ว กดเพื่อดูโปรไฟล์และรีวิว</p>
    <div class="sc-verified">${list.map(([code, p]) => {
      const rt = ratingMap[p.twb_code] || ratingMap[code];
      return `<a class="sc-vf" href="#profile/${esc(p.id)}">
        <span class="sc-vf-av">${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="" loading="lazy">` : '<i class="ph-fill ph-user-circle"></i>'}</span>
        <span class="sc-vf-mid"><b>${esc(p.display_name || p.username || 'สมาชิก')}</b><small>${esc(p.page_name || '')}</small></span>
        <span class="sc-vf-end"><span class="mb-pill mb-stg-adult">${esc(p.twb_code)}</span>${rt ? `<small>★ ${esc(rt.avg_rating)}</small>` : ''}</span>
      </a>`;
    }).join('')}</div>`;
}

function sellerCardHTML(s, ratingMap, i = 0, masked = false, linked = null) {
  const rt = ratingMap[s.code];
  return `
    <div class="sc-card ld-stagger" data-code="${esc(s.code)}" data-masked="${masked ? 1 : ''}" role="button" tabindex="0" style="animation-delay:${Math.min(i, 8) * 40}ms">
      <div class="sc-card-top">
        <span class="mb-pill mb-stg-adult">${esc(masked ? maskCode(s.code) : s.code)}</span>
        ${rt ? `<span class="sc-card-count">${rt.review_count} รีวิว</span>` : '<span class="sc-card-count">ยังไม่มีรีวิว</span>'}
      </div>
      <b class="sc-card-name">${esc(s.name || '-')}</b>
      ${s.facebook ? `<small class="sc-card-fb"><i class="ph-fill ph-facebook-logo"></i>${esc(s.facebook)}</small>` : ''}
      <div class="sc-card-stars">${starsHTML(rt ? rt.avg_rating : 0, 15)}${rt ? `<b class="sc-card-avg">${rt.avg_rating}</b>` : ''}</div>
      ${masked ? '' : linkedHTML(linked)}
    </div>`;
}

async function renderList(root) {
  root.innerHTML = `<div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>`;
  const [sellers, ratingMap, linked] = await Promise.all([fetchSellers(), fetchRatingMap(), linkedAccounts()]);

  if (state.loadError) {
    root.innerHTML = `<div class="sc-intro-actions" style="margin-bottom:12px"><a class="btn sr-btn-red sc-apply-btn" href="#credit/scam"><i class="ph-fill ph-siren"></i>แจ้งเตือนคนโกง</a></div>`
      + `<div class="mb-empty"><i class="ph-fill ph-plug"></i><p>${esc(state.loadError)}</p><button type="button" class="btn primary" id="sc-retry">ลองใหม่</button></div>` + verifiedHTML(linked, ratingMap);
    $('#sc-retry').addEventListener('click', () => renderList(root));
    return;
  }

  const draw = () => {
    const q = state.query.trim().toLowerCase();
    const body = $('#sc-list-body');
    const tip = msg => `<div class="mb-empty"><i class="ph-fill ph-magnifying-glass"></i><p>${msg}</p></div>`;
    if (!q) {
      body.innerHTML = tip(`มีผู้ขายที่ได้รหัสแล้ว ${sellers.length} คน<br>ถามรหัส TWB จากผู้ขาย แล้วพิมพ์ค้นหาด้านบน เพื่อเช็คว่าชื่อและเฟซบุ๊กตรงกับคนที่คุยอยู่ไหม`)
        + verifiedHTML(linked, ratingMap);
      return;
    }
    const wanted = normCode(q);
    const byCode = wanted ? sellers.filter(s => normCode(s.code) === wanted) : [];
    let list = byCode, masked = false;
    if (!byCode.length) {
      if (wanted || q.length < 3) {
        body.innerHTML = tip(wanted ? 'ไม่พบรหัสนี้ในระบบ ระวังผู้ขายที่อ้างรหัสนี้' : 'พิมพ์รหัสเต็ม เช่น TWB117 หรือชื่อ/เฟซบุ๊กอย่างน้อย 3 ตัวอักษร');
        return;
      }
      list = sellers.filter(s => [s.name, s.facebook].join(' ').toLowerCase().includes(q)).slice(0, 12);
      masked = true;
    }
    body.innerHTML = list.length === 0
      ? tip('ไม่พบผู้ขายที่ค้นหา')
      : (masked ? '<p class="sc-mask-note"><i class="ph-fill ph-eye-slash"></i>ค้นด้วยชื่อจะไม่แสดงรหัส ถ้าจะยืนยันตัวผู้ขาย ให้ถามรหัสจากเขาแล้วค้นด้วยรหัส</p>' : '')
        + `<div class="sc-cards">${list.map((s, i) => sellerCardHTML(s, ratingMap, i, masked, linked[normCode(s.code)])).join('')}</div>`;
    root.querySelectorAll('.sc-card').forEach(el =>
      el.addEventListener('click', () => renderDetail(root, el.dataset.code, !!el.dataset.masked)));
  };

  root.innerHTML = `
    <div class="sc-intro">
      <i class="ph-fill ph-shield-check"></i>
      <div>
        <p>ตรวจสอบรหัสสมาชิกผู้ขาย (TWB...) ก่อนซื้อขาย และช่วยกันให้คะแนน/คอมเมนต์ตามประสบการณ์จริง เพื่อความปลอดภัยของทุกคนในกลุ่ม</p>
        <div class="sc-intro-actions">
          <a class="btn primary sc-apply-btn" href="${SELLER_API_URL}?page=register" target="_blank" rel="noopener"><i class="ph-fill ph-identification-badge"></i>สมัครรหัสสมาชิก</a>
          <a class="btn sr-btn-red sc-apply-btn" href="#credit/scam"><i class="ph-fill ph-siren"></i>แจ้งเตือนคนโกง</a>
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
    <input type="search" class="stats-search" id="sc-search" placeholder="ค้นหาด้วยรหัส TWB เช่น TWB117 หรือชื่อ / เฟซบุ๊ก">
    <div id="sc-list-body"></div>`;

  /* ช่องค้นหาต้องตรงกับผลที่แสดง (กลับจากหน้ารายละเอียดยังเห็นคำค้นเดิม ลบคำค้นแล้วกลับไปหน้าภาพรวม) */
  $('#sc-search').value = state.query;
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

async function renderDetail(root, code, masked = false) {
  root.innerHTML = `<div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>`;
  const sellers = await fetchSellers();
  const seller = sellers.find(s => s.code === code);
  if (state.loadError) {
    root.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-plug"></i><p>${esc(state.loadError)}</p><button type="button" class="btn primary" id="sc-retry">ลองใหม่</button></div>`;
    $('#sc-retry').addEventListener('click', () => renderDetail(root, code, masked));
    return;
  }
  if (!seller) { root.innerHTML = '<div class="empty">ไม่พบผู้ขายรายนี้</div>'; return; }

  const [ratingMap, reviews] = await Promise.all([fetchRatingMap(), fetchReviews(code)]);
  const rt = ratingMap[code];
  const linkedMap = masked ? {} : await linkedAccounts();
  const profile = window.getCurrentProfile && window.getCurrentProfile();
  const myReview = profile ? reviews.find(r => r.rater_id === profile.id) : null;

  root.innerHTML = `
    <button type="button" class="mb-back" id="sc-back"><i class="ph-fill ph-arrow-left"></i>กลับ</button>
    <div class="mb-detail-head">
      <div class="mb-thumb big"><i class="ph-fill ph-user-circle"></i></div>
      <div>
        <h2>${esc(seller.name || '-')}</h2>
        <p class="mb-sub">${esc(masked ? maskCode(seller.code) : seller.code)}${seller.facebook ? ` · ${esc(seller.facebook)}` : ''}</p>
        <div class="sc-detail-stars">${starsHTML(rt ? rt.avg_rating : 0, 18)}
          ${rt ? `<b>${rt.avg_rating}</b><span class="mb-sub" style="margin:0">(${rt.review_count} รีวิว)</span>` : '<span class="mb-sub" style="margin:0">ยังไม่มีคนให้คะแนน</span>'}
        </div>
      </div>
    </div>

    ${masked ? '' : linkedHTML(linkedMap[normCode(code)], true)}
    <div id="sc-form-slot"></div>

    <h3 class="mb-tl-head">รีวิวจากสมาชิก (${reviews.length})</h3>
    <div id="sc-reviews">
      ${reviews.length === 0
        ? '<p class="mb-note-line">ยังไม่มีคนให้คะแนนผู้ขายรายนี้ เป็นคนแรกได้เลยครับ</p>'
        : reviews.map(r => reviewCardHTML(r, profile?.id)).join('')}
    </div>`;

  $('#sc-back').addEventListener('click', () => renderList(root));
  renderForm($('#sc-form-slot'), seller, profile, myReview, masked);

  root.querySelectorAll('.sc-review-del').forEach(btn => btn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'ลบรีวิวของฉัน?', message: 'ลบแล้วไม่สามารถกู้คืนได้', danger: true, confirmLabel: 'ลบรีวิว' });
    if (!ok) return;
    const { error } = await sb.from('seller_reviews').delete().eq('id', btn.dataset.id);
    if (error) { toast('ลบไม่สำเร็จ: ' + error.message); return; }
    toast('ลบรีวิวแล้ว');
    renderDetail(root, code, masked);
  }));
}

function renderForm(slot, seller, profile, myReview, masked = false) {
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
    renderDetail(document.getElementById('credit-root'), seller.code, masked);
  });
}

async function go(arg) {
  const root = $('#credit-root');
  if (!root) return;
  /* #credit/scam = รายการแจ้งเตือนคนโกง, #credit/<id> = โพสต์แจ้งโกงโพสต์เดียว (js/scam-reports.js) */
  if (window.ldScam && window.ldScam.handles(arg)) return window.ldScam.show(root, arg);
  state.query = ''; /* เปิดแท็บใหม่ทุกครั้งเริ่มจากหน้าภาพรวม */
  await renderList(root);
}

/* รีโหลดทุกครั้งที่เปิดแท็บนี้ กันข้อมูลค้าง */
window.addEventListener('tab-shown', e => { if (e.detail.tab === 'credit') go(e.detail.arg); });

})();
