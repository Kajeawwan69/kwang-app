/* แท็บรหัสซื้อขาย > ปุ่มแดง "แจ้งเตือนคนโกง"
   - สมาชิกโพสต์แจ้งคนโกง: ชื่อ เฟซบุ๊ก เบอร์ เลขบัญชี ยอดเงิน รายละเอียด + รูปหลักฐาน (R2) ไม่เกิน 4 รูป
   - ทุกคนเปิดอ่าน/ค้นหาได้ ลิงก์ #credit/scam (รายการ) และ #credit/<id> (โพสต์เดียว) แชร์ลงกลุ่มได้
   - คนที่ถูกแจ้ง กด "ติดต่อแอดมินเพื่อชี้แจง" ข้อความเข้ากล่องแจ้งข้อเสนอแนะของแอดมิน
   - แอดมินเปลี่ยนสถานะ (รอตรวจสอบ / ยืนยันแล้ว / เคลียร์แล้ว) และเขียนหมายเหตุผลการชี้แจงได้
   กติกาทั้งหมดบังคับที่ฐานข้อมูล (sql/scam_reports.sql) */
(() => {
'use strict';

const sb = window.sb;
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = msg => window.ldToast && window.ldToast(msg);
const me = () => (window.getCurrentProfile && window.getCurrentProfile()) || null;
const isStaff = () => { const p = me(); return !!p && ['admin', 'moderator'].includes(p.role); };
const nameOf = p => (p && (p.display_name || p.username)) || 'สมาชิก';
const IMG_OK = /^https:\/\/img\.liangduang\.com\/[\w./-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_FB = 'https://www.facebook.com/PhuBaoKhaiDuangBeetles';
const PAGE = 20;
const MAX_PHOTOS = 4;
const REPORTER = 'reporter:profiles!scam_reports_reporter_id_fkey(id, username, display_name, avatar_url)';
const COLS = `id, reporter_id, scammer_name, scammer_facebook, scammer_phone, scammer_bank, amount, body, image_urls, status, admin_note, created_at, updated_at, ${REPORTER}`;

const STATUS = {
  pending:  { name: 'รอแอดมินตรวจสอบ', cls: 'sr-st-pending',  icon: 'ph-hourglass-medium' },
  verified: { name: 'แอดมินยืนยันแล้ว',  cls: 'sr-st-verified', icon: 'ph-warning-octagon' },
  cleared:  { name: 'เคลียร์แล้ว / ชี้แจงแล้ว', cls: 'sr-st-cleared', icon: 'ph-check-circle' },
};

const fmtDate = iso => {
  try { return new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: '2-digit' }); }
  catch { return ''; }
};
const fmtBaht = n => Number(n).toLocaleString('th-TH') + ' บาท';
const fbLink = v => /^https:\/\/([\w-]+\.)*(facebook\.com|fb\.com|fb\.me)\//i.test(v || '') ? v : '';

const list = { items: [], done: false, q: '' };

function statusPill(s) {
  const st = STATUS[s] || STATUS.pending;
  return `<span class="sr-st ${st.cls}"><i class="ph-fill ${st.icon}"></i>${st.name}</span>`;
}

function cardHTML(r) {
  const tags = [
    r.scammer_phone && `<span><i class="ph ph-phone"></i>${esc(r.scammer_phone)}</span>`,
    r.scammer_bank && `<span><i class="ph ph-bank"></i>${esc(r.scammer_bank)}</span>`,
    r.amount && `<span><i class="ph ph-money"></i>${esc(fmtBaht(r.amount))}</span>`,
  ].filter(Boolean).join('');
  return `
    <a class="sr-card" href="#credit/${esc(r.id)}">
      <div class="sr-card-top"><b>${esc(r.scammer_name)}</b>${statusPill(r.status)}</div>
      ${tags ? `<div class="sr-tags">${tags}</div>` : ''}
      <p class="sr-excerpt">${esc(r.body.slice(0, 140))}${r.body.length > 140 ? '…' : ''}</p>
      <small class="sr-meta">แจ้งโดย ${esc(nameOf(r.reporter))} · ${esc(fmtDate(r.created_at))}${r.image_urls && r.image_urls.length ? ` · <i class="ph ph-image"></i>${r.image_urls.length}` : ''}</small>
    </a>`;
}

/* ค้นด้วยชื่อ / เฟซบุ๊ก / เบอร์ / เลขบัญชี (ตัดอักขระที่มีความหมายใน filter ของ PostgREST ออก) */
async function fetchPage(from) {
  let qb = sb.from('scam_reports').select(COLS).order('created_at', { ascending: false }).range(from, from + PAGE - 1);
  const q = list.q.replace(/[,()%*\\:"']/g, ' ').trim();
  if (q) {
    const digits = q.replace(/\D/g, '');
    const ors = ['scammer_name', 'scammer_facebook', 'scammer_phone', 'scammer_bank'].map(c => `${c}.ilike.%${q}%`);
    if (digits.length >= 4 && digits !== q) ors.push(`scammer_phone.ilike.%${digits}%`, `scammer_bank.ilike.%${digits}%`);
    qb = qb.or(ors.join(','));
  }
  const { data, error } = await qb;
  if (error) throw error;
  return data || [];
}

async function showList(root) {
  root.innerHTML = `
    <button type="button" class="mb-back" id="sr-back"><i class="ph-fill ph-arrow-left"></i>กลับไปหน้ารหัสซื้อขาย</button>
    <div class="sr-hero">
      <i class="ph-fill ph-siren"></i>
      <div>
        <h2>แจ้งเตือนคนโกง</h2>
        <p>เคยโดนโกงจากการซื้อขายด้วง แจ้งไว้ตรงนี้เพื่อเตือนเพื่อนสมาชิก ก่อนโอนเงินลองค้นชื่อ เบอร์ หรือเลขบัญชีของคนที่คุยอยู่ก่อนทุกครั้ง</p>
        <button type="button" class="btn sr-btn-red" id="sr-new"><i class="ph-fill ph-megaphone"></i>โพสต์แจ้งคนโกง</button>
      </div>
    </div>
    <p class="sr-disclaimer"><i class="ph-fill ph-info"></i>โพสต์ที่ยังไม่ผ่านการตรวจสอบเป็นข้อมูลจากผู้แจ้งเท่านั้น ถ้าคุณถูกแจ้งและข้อมูลไม่ถูกต้อง หรือเคลียร์กันแล้ว เปิดโพสต์แล้วกด "ติดต่อแอดมินเพื่อชี้แจง" ได้</p>
    <input type="search" class="stats-search" id="sr-search" placeholder="ค้นหาชื่อ / เฟซบุ๊ก / เบอร์โทร / เลขบัญชี">
    <div id="sr-list"></div>`;
  $('#sr-back').addEventListener('click', () => window.go('credit'));
  $('#sr-new').addEventListener('click', openCompose);
  const search = $('#sr-search');
  search.value = list.q;
  let t;
  search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { list.q = search.value; load(true); }, 350); });
  await load(true);
}

async function load(reset) {
  const box = $('#sr-list');
  if (!box) return;
  if (reset) { list.items = []; list.done = false; box.innerHTML = '<div class="skel skel-row"></div><div class="skel skel-row"></div>'; }
  try {
    const rows = await fetchPage(list.items.length);
    list.items.push(...rows);
    list.done = rows.length < PAGE;
  } catch (err) {
    box.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-plug"></i><p>${esc(err.message && /scam_reports/.test(err.message) ? 'ระบบแจ้งเตือนคนโกงยังไม่พร้อมใช้งาน (แอดมินยังไม่ได้ติดตั้งฐานข้อมูล)' : 'โหลดไม่สำเร็จ ลองใหม่อีกครั้ง')}</p></div>`;
    return;
  }
  if (!list.items.length) {
    box.innerHTML = `<div class="mb-empty"><i class="ph-fill ph-shield-check"></i><p>${list.q.trim() ? 'ไม่พบรายชื่อนี้ในรายการแจ้งโกง (ไม่ได้แปลว่าปลอดภัย 100% ซื้อขายผ่านผู้มีรหัส TWB จะอุ่นใจกว่า)' : 'ยังไม่มีการแจ้งคนโกง'}</p></div>`;
    return;
  }
  box.innerHTML = `<div class="sr-cards">${list.items.map(cardHTML).join('')}</div>`
    + (list.done ? '' : '<button type="button" class="btn ghost sr-more" id="sr-more">โหลดเพิ่ม</button>');
  const more = $('#sr-more');
  if (more) more.addEventListener('click', () => { more.disabled = true; load(false); });
}

/* ---------- โพสต์เดียว ---------- */

async function showDetail(root, id) {
  root.innerHTML = '<div class="skel skel-row"></div><div class="skel skel-row"></div>';
  const { data: r, error } = await sb.from('scam_reports').select(COLS).eq('id', id).maybeSingle();
  if (error || !r) {
    root.innerHTML = `<button type="button" class="mb-back" id="sr-back"><i class="ph-fill ph-arrow-left"></i>กลับ</button>
      <div class="mb-empty"><i class="ph-fill ph-magnifying-glass"></i><p>ไม่พบโพสต์นี้ อาจถูกลบไปแล้ว</p></div>`;
    $('#sr-back').addEventListener('click', () => window.go('credit/scam'));
    return;
  }
  const p = me();
  const mine = p && p.id === r.reporter_id;
  const staff = isStaff();
  const fb = fbLink(r.scammer_facebook);
  const imgs = (r.image_urls || []).filter(u => IMG_OK.test(u));
  const row = (icon, label, val) => val ? `<div class="sr-row"><i class="ph ${icon}"></i><span>${label}</span><b>${val}</b></div>` : '';

  root.innerHTML = `
    <button type="button" class="mb-back" id="sr-back"><i class="ph-fill ph-arrow-left"></i>รายการแจ้งเตือนคนโกง</button>
    <div class="sr-detail">
      <div class="sr-card-top"><h2>${esc(r.scammer_name)}</h2>${statusPill(r.status)}</div>
      <div class="sr-rows">
        ${row('ph-facebook-logo', 'เฟซบุ๊ก', fb ? `<a href="${esc(fb)}" target="_blank" rel="noopener nofollow">${esc(fb)}</a>` : esc(r.scammer_facebook || ''))}
        ${row('ph-phone', 'เบอร์โทร', esc(r.scammer_phone || ''))}
        ${row('ph-bank', 'บัญชีธนาคาร', esc(r.scammer_bank || ''))}
        ${row('ph-money', 'ยอดเงินที่เสียหาย', r.amount ? esc(fmtBaht(r.amount)) : '')}
      </div>
      <p class="sr-body">${esc(r.body)}</p>
      ${imgs.length ? `<div class="fr-imgs">${imgs.map(u => `<a class="fr-img" href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="รูปหลักฐาน" loading="lazy"></a>`).join('')}</div>` : ''}
      <small class="sr-meta">แจ้งโดย <a href="#profile/${esc(r.reporter_id)}">${esc(nameOf(r.reporter))}</a> · ${esc(fmtDate(r.created_at))}</small>
      ${r.admin_note ? `<div class="sr-note"><i class="ph-fill ph-shield-check"></i><div><b>หมายเหตุจากแอดมิน</b><p>${esc(r.admin_note)}</p></div></div>` : ''}
      ${mine || staff ? `<div class="sr-own"><button type="button" class="btn danger" id="sr-del"><i class="ph ph-trash"></i>ลบโพสต์</button></div>` : ''}
    </div>

    <div class="sr-appeal">
      <i class="ph-fill ph-hand-palm"></i>
      <div>
        <b>คุณคือคนที่ถูกแจ้งในโพสต์นี้?</b>
        <p>ถ้าข้อมูลไม่ถูกต้อง ส่งของแล้ว คืนเงินแล้ว หรือเคลียร์กันได้แล้ว ติดต่อแอดมินเพื่อชี้แจงพร้อมหลักฐานได้ แอดมินจะตรวจสอบและอัปเดตสถานะหรือลบโพสต์ให้</p>
        <div class="sc-intro-actions">
          <button type="button" class="btn primary sc-apply-btn" id="sr-appeal"><i class="ph-fill ph-chat-circle-text"></i>ติดต่อแอดมินเพื่อชี้แจง</button>
          <a class="btn ghost sc-apply-btn" href="${ADMIN_FB}" target="_blank" rel="noopener"><i class="ph-fill ph-facebook-logo"></i>ทักแอดมินทางเพจ</a>
        </div>
      </div>
    </div>

    ${staff ? `
    <div class="stats-form sr-admin">
      <label>แอดมิน: สถานะโพสต์</label>
      <select id="sr-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${r.status === k ? ' selected' : ''}>${v.name}</option>`).join('')}</select>
      <div class="field" style="margin-top:10px">
        <textarea id="sr-note" rows="3" maxlength="1000" placeholder="หมายเหตุที่ทุกคนเห็น เช่น ผลการชี้แจง หรือเหตุผลที่ยืนยัน">${esc(r.admin_note || '')}</textarea>
      </div>
      <div class="submit-row"><button type="button" class="btn primary" id="sr-save" style="flex:1">บันทึกสถานะ</button></div>
    </div>` : ''}`;

  $('#sr-back').addEventListener('click', () => window.go('credit/scam'));
  $('#sr-appeal').addEventListener('click', () => openAppeal(r));
  const del = $('#sr-del');
  if (del) del.addEventListener('click', () => confirmBox('ลบโพสต์นี้?', 'ลบแล้วกู้คืนไม่ได้', async () => {
    const { error: e } = await sb.rpc('scam_delete_report', { p_id: r.id });
    if (e) { toast(e.message); return; }
    toast('ลบโพสต์แล้ว');
    window.go('credit/scam');
  }));
  const save = $('#sr-save');
  if (save) save.addEventListener('click', async () => {
    save.disabled = true;
    const { error: e } = await sb.rpc('scam_set_status', { p_id: r.id, p_status: $('#sr-status').value, p_note: $('#sr-note').value });
    if (e) { toast(e.message); save.disabled = false; return; }
    toast('บันทึกแล้ว');
    showDetail(root, r.id);
  });
}

/* ---------- กล่องข้อความ ---------- */

function closeModal() { $('#modal-slot').innerHTML = ''; }

function confirmBox(title, sub, onYes) {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="sr-ov"><div class="modal">
    <h3>${esc(title)}</h3>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
    <div class="modal-actions"><button type="button" class="btn ghost" id="sr-no">ยกเลิก</button><button type="button" class="btn danger" id="sr-yes">ลบ</button></div>
  </div></div>`;
  $('#sr-no').addEventListener('click', closeModal);
  $('#sr-ov').addEventListener('click', e => { if (e.target.id === 'sr-ov') closeModal(); });
  $('#sr-yes').addEventListener('click', async () => { $('#sr-yes').disabled = true; closeModal(); await onYes(); });
}

/* คำชี้แจงส่งเข้า "แจ้งข้อเสนอแนะ" (ตาราง feedback) แอดมินเห็นในกล่องข้อความเดิม พร้อมลิงก์โพสต์ */
function openAppeal(r) {
  if (!me()) { window.openAuthModal('login'); return; }
  const head = `[ขอชี้แจงโพสต์แจ้งโกง] ${r.scammer_name.slice(0, 60)} — liangduang.com/community.html#credit/${r.id}\n`;
  const max = 1000 - head.length;
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="sr-ov"><div class="modal" style="max-width:480px">
    <button type="button" class="close" id="sr-x">&times;</button>
    <h3>ติดต่อแอดมินเพื่อชี้แจง</h3>
    <p class="sub">เล่าเหตุการณ์จากฝั่งคุณ และบอกช่องทางที่แอดมินติดต่อกลับได้ (เฟซบุ๊ก/ไลน์/เบอร์) ถ้ามีหลักฐาน เช่น สลิปโอนคืน หรือเลขพัสดุ ใส่มาด้วยได้เลย</p>
    <form id="sr-form">
      <textarea id="sr-msg" required minlength="10" maxlength="${max}" rows="6" placeholder="เช่น ส่งของไปแล้ว เลขพัสดุ TH123... / คืนเงินแล้วเมื่อวันที่ ..."></textarea>
      <div class="fr-count"><span id="sr-n">0</span>/${max}</div>
      <div class="err" id="sr-err"></div>
      <div class="modal-actions"><button type="submit" class="btn primary" id="sr-send" style="flex:1">ส่งถึงแอดมิน</button></div>
    </form>
  </div></div>`;
  $('#sr-x').addEventListener('click', closeModal);
  $('#sr-ov').addEventListener('click', e => { if (e.target.id === 'sr-ov') closeModal(); });
  const msg = $('#sr-msg');
  msg.addEventListener('input', () => { $('#sr-n').textContent = msg.value.length; });
  $('#sr-form').addEventListener('submit', async e => {
    e.preventDefault();
    const text = msg.value.trim();
    if (text.length < 10) { $('#sr-err').textContent = 'เขียนรายละเอียดอีกนิดครับ'; return; }
    const btn = $('#sr-send'); btn.disabled = true;
    const { error } = await sb.rpc('submit_feedback', { p_category: 'อื่นๆ', p_message: head + text });
    if (error) { $('#sr-err').textContent = error.message; btn.disabled = false; return; }
    closeModal();
    toast('ส่งคำชี้แจงถึงแอดมินแล้ว ดูสถานะได้ที่แท็บแจ้งข้อเสนอแนะ');
  });
}

function openCompose() {
  const p = me();
  if (!p) { window.openAuthModal('login'); return; }
  let files = [];
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="sr-ov"><div class="modal" style="max-width:520px">
    <button type="button" class="close" id="sr-x">&times;</button>
    <h3>โพสต์แจ้งคนโกง</h3>
    <p class="sub">แจ้งเฉพาะเรื่องจริงที่มีหลักฐาน ห้ามใส่ร้าย โพสต์จะขึ้นสถานะ "รอแอดมินตรวจสอบ" จนกว่าแอดมินจะยืนยัน</p>
    <form id="sr-form">
      <label for="sr-name">ชื่อคนที่โกง (ชื่อเฟซบุ๊ก / ชื่อจริง) *</label>
      <input id="sr-name" required minlength="2" maxlength="120" placeholder="เช่น สมชาย ขายด้วง">
      <label for="sr-fb">ลิงก์เฟซบุ๊ก</label>
      <input id="sr-fb" type="url" maxlength="300" placeholder="https://facebook.com/...">
      <div class="au-2col">
        <div><label for="sr-phone">เบอร์โทร</label><input id="sr-phone" type="tel" maxlength="40" placeholder="08x-xxx-xxxx"></div>
        <div><label for="sr-amount">ยอดเงินที่เสียหาย (บาท)</label><input id="sr-amount" type="number" min="0" max="100000000" inputmode="numeric" placeholder="เช่น 1500"></div>
      </div>
      <label for="sr-bank">บัญชีธนาคาร / พร้อมเพย์</label>
      <input id="sr-bank" maxlength="120" placeholder="เช่น กสิกร 123-4-56789-0 ชื่อบัญชี ...">
      <label for="sr-body">เล่าเหตุการณ์ *</label>
      <textarea id="sr-body" required minlength="20" maxlength="3000" rows="6" placeholder="ซื้ออะไร ตกลงกันยังไง โอนวันไหน เกิดอะไรขึ้นหลังโอน"></textarea>
      <div class="fr-count"><span id="sr-n">0</span>/3000</div>
      <input type="file" id="sr-file" accept="image/*" multiple hidden>
      <div class="au-photos" id="sr-photos"></div>
      <p class="au-fine" style="margin:4px 0 0">แนบหลักฐานได้สูงสุด ${MAX_PHOTOS} รูป เช่น สลิปโอน แชท (ควรปิดข้อมูลส่วนตัวของคุณเองก่อน)</p>
      <div class="err" id="sr-err"></div>
      <div class="modal-actions"><button type="submit" class="btn sr-btn-red" id="sr-submit" style="flex:1">โพสต์แจ้งเตือน</button></div>
    </form>
  </div></div>`;
  $('#sr-x').addEventListener('click', closeModal);
  $('#sr-ov').addEventListener('click', e => { if (e.target.id === 'sr-ov') closeModal(); });
  const body = $('#sr-body');
  body.addEventListener('input', () => { $('#sr-n').textContent = body.value.length; });

  const drawPhotos = () => {
    const box = $('#sr-photos');
    box.innerHTML = files.map((f, i) => `
      <div class="au-photo"><img src="${f.url}" alt="รูปที่ ${i + 1}">
        <button type="button" class="au-photo-x" data-i="${i}" aria-label="ลบรูปที่ ${i + 1}">&times;</button></div>`).join('')
      + (files.length < MAX_PHOTOS ? `<label class="au-photo au-photo-add" for="sr-file"><i class="ph ph-camera"></i><span>เพิ่มรูป</span></label>` : '');
    box.querySelectorAll('.au-photo-x').forEach(b => b.addEventListener('click', () => {
      URL.revokeObjectURL(files[+b.dataset.i].url);
      files.splice(+b.dataset.i, 1); drawPhotos();
    }));
  };
  drawPhotos();
  const fileIn = $('#sr-file');
  fileIn.addEventListener('change', async () => {
    const picked = [...fileIn.files].filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
    fileIn.value = '';
    const room = MAX_PHOTOS - files.length;
    if (picked.length > room) toast(`แนบได้สูงสุด ${MAX_PHOTOS} รูป เลือกไว้ ${room} รูปแรก`);
    const btn = $('#sr-submit'); btn.disabled = true;
    try {
      for (const f of picked.slice(0, room)) {
        try { const file = await window.ldPrepareImage(f); files.push({ file, url: URL.createObjectURL(file) }); drawPhotos(); }
        catch (err) { toast(err.message || 'แปลงรูปไม่สำเร็จ'); }
      }
    } finally { btn.disabled = false; }
  });

  $('#sr-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#sr-submit'); const errEl = $('#sr-err');
    errEl.textContent = ''; btn.disabled = true;
    try {
      let urls = [];
      if (files.length) {
        btn.textContent = 'กำลังอัปโหลดรูป...';
        urls = await Promise.all(files.map(async (f, i) => {
          const blob = await window.resizeImage(f.file, 1280, 0.8, 'image/webp');
          const url = await window.uploadR2(blob, 'scam-' + (i + 1), 'forum').catch(() => null);
          if (!url) throw new Error('อัปโหลดรูปไม่สำเร็จ (วันนี้อาจอัปโหลดครบจำนวนแล้ว) ลองใหม่ หรือโพสต์โดยไม่แนบรูป');
          return url;
        }));
      }
      btn.textContent = 'กำลังโพสต์...';
      const amt = $('#sr-amount').value.trim();
      const { data: id, error } = await sb.rpc('scam_create_report', {
        p_name: $('#sr-name').value, p_facebook: $('#sr-fb').value, p_phone: $('#sr-phone').value,
        p_bank: $('#sr-bank').value, p_amount: amt ? parseInt(amt, 10) : null, p_body: body.value, p_image_urls: urls,
      });
      if (error) throw error;
      files.forEach(f => URL.revokeObjectURL(f.url));
      closeModal(); toast('โพสต์แจ้งเตือนแล้ว');
      window.go('credit/' + id);
    } catch (err) {
      errEl.textContent = err.message || 'ไม่สำเร็จ';
      btn.disabled = false; btn.textContent = 'โพสต์แจ้งเตือน';
    }
  });
}

/* seller-credit.js เรียกเมื่อเปิด #credit/scam หรือ #credit/<id> */
window.ldScam = {
  handles: arg => arg === 'scam' || UUID.test(arg || ''),
  show: (root, arg) => (arg === 'scam' ? showList(root) : showDetail(root, arg)),
};
})();
