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
const caseNo = id => 'LD-' + String(id).replace(/-/g, '').slice(0, 6).toUpperCase();

function cardHTML(r) {
  const cell = (label, val) => `<div><span>${label}</span><b>${val ? esc(val) : '<em>ไม่ระบุ</em>'}</b></div>`;
  return `
    <a class="sr-case sr-case-${esc(r.status)}" href="#credit/${esc(r.id)}">
      <div class="sr-case-bar">
        <span class="sr-case-no">เคส ${caseNo(r.id)}</span>
        ${statusPill(r.status)}
      </div>
      <div class="sr-case-main">
        <span class="sr-case-label">ผู้ถูกแจ้ง</span>
        <b class="sr-case-name">${esc(r.scammer_name)}</b>
        <div class="sr-case-grid">
          ${cell('เบอร์โทร', r.scammer_phone)}
          ${cell('บัญชี', r.scammer_bank)}
          ${cell('ความเสียหาย', r.amount ? fmtBaht(r.amount) : '')}
        </div>
      </div>
      <div class="sr-case-foot">
        <span>แจ้งเมื่อ ${esc(fmtDate(r.created_at))}${r.image_urls && r.image_urls.length ? ` · หลักฐาน ${r.image_urls.length} รูป` : ''}</span>
        <span class="sr-case-open">ดูรายละเอียด<i class="ph ph-caret-right"></i></span>
      </div>
    </a>`;
}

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

async function fetchStats() {
  const head = { count: 'exact', head: true };
  const [all, ver] = await Promise.all([
    sb.from('scam_reports').select('id', head),
    sb.from('scam_reports').select('id', head).eq('status', 'verified'),
  ]);
  return { all: all.count, verified: ver.count };
}

async function showList(root) {
  root.innerHTML = `
    <button type="button" class="mb-back" id="sr-back"><i class="ph-fill ph-arrow-left"></i>กลับไปหน้ารหัสซื้อขาย</button>
    <section class="sr-hq">
      <div class="sr-hq-tape" aria-hidden="true"></div>
      <div class="sr-hq-body">
        <span class="sr-hq-kicker"><i class="ph-fill ph-warning-octagon"></i>SCAM ALERT · LIANGDUANG</span>
        <h2>ระบบแจ้งเตือนคนโกง</h2>
        <p>ฐานข้อมูลการโกงในการซื้อขายด้วง รวบรวมจากสมาชิกและตรวจสอบโดยแอดมิน ใช้ตรวจสอบก่อนโอนเงินทุกครั้ง</p>
        <div class="sr-hq-stats">
          <div><b id="sr-stat-all">–</b><span>เคสทั้งหมด</span></div>
          <div><b id="sr-stat-ver">–</b><span>ยืนยันโดยแอดมิน</span></div>
        </div>
        <button type="button" class="btn sr-btn-red" id="sr-new"><i class="ph-fill ph-file-plus"></i>ยื่นเรื่องแจ้งคนโกง</button>
      </div>
    </section>

    <div class="sr-check">
      <b><i class="ph-fill ph-list-checks"></i>ก่อนโอนเงิน ตรวจ 3 ข้อ</b>
      <ol>
        <li>ค้นชื่อ เบอร์ และเลขบัญชีของผู้ขายในช่องด้านล่าง</li>
        <li>ขอรหัส TWB แล้วค้นในหน้ารหัสซื้อขาย ว่าชื่อและเฟซบุ๊กตรงกัน</li>
        <li>ชื่อบัญชีที่โอนต้องตรงกับชื่อผู้ขาย</li>
      </ol>
    </div>

    <div class="sr-search-wrap">
      <i class="ph ph-magnifying-glass"></i>
      <input type="search" class="stats-search" id="sr-search" placeholder="ค้นหาชื่อ / เฟซบุ๊ก / เบอร์โทร / เลขบัญชี">
    </div>
    <p class="sr-disclaimer"><i class="ph-fill ph-scales"></i>เคสสถานะ "รอแอดมินตรวจสอบ" เป็นข้อมูลจากผู้แจ้งฝ่ายเดียว ผู้ถูกแจ้งมีสิทธิ์ชี้แจงได้ทุกเคส โดยเปิดเคสแล้วกด "ติดต่อแอดมินเพื่อชี้แจง"</p>
    <div id="sr-list"></div>`;
  $('#sr-back').addEventListener('click', () => window.go('credit'));
  $('#sr-new').addEventListener('click', openCompose);
  const search = $('#sr-search');
  search.value = list.q;
  let t;
  search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { list.q = search.value; load(true); }, 350); });
  fetchStats().then(s => {
    const a = $('#sr-stat-all'), v = $('#sr-stat-ver');
    if (a && s.all != null) a.textContent = s.all.toLocaleString('th-TH');
    if (v && s.verified != null) v.textContent = s.verified.toLocaleString('th-TH');
  }).catch(() => {});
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
  const field = (label, val, mono) => `<div class="sr-field"><span>${label}</span><b${mono ? ' class="sr-mono"' : ''}>${val || '<em>ไม่ระบุ</em>'}</b></div>`;
  const st = STATUS[r.status] || STATUS.pending;

  root.innerHTML = `
    <button type="button" class="mb-back" id="sr-back"><i class="ph-fill ph-arrow-left"></i>รายการแจ้งเตือนคนโกง</button>
    <article class="sr-file sr-case-${esc(r.status)}">
      <header class="sr-file-head">
        <div>
          <span class="sr-file-kicker">แฟ้มเคสแจ้งโกง</span>
          <span class="sr-file-no">${caseNo(r.id)}</span>
        </div>
        ${statusPill(r.status)}
      </header>
      <div class="sr-file-status"><i class="ph-fill ${st.icon}"></i>${
        r.status === 'verified' ? 'แอดมินตรวจสอบหลักฐานแล้ว ยืนยันว่าเป็นการโกงจริง'
        : r.status === 'cleared' ? 'เรื่องนี้ได้รับการชี้แจงหรือเคลียร์กันเรียบร้อยแล้ว'
        : 'ข้อมูลจากผู้แจ้งฝ่ายเดียว อยู่ระหว่างรอแอดมินตรวจสอบหลักฐาน'}</div>

      <section class="sr-sec">
        <h4>ข้อมูลผู้ถูกแจ้ง</h4>
        <div class="sr-file-name">${esc(r.scammer_name)}</div>
        <div class="sr-fields">
          ${field('เฟซบุ๊ก', fb ? `<a href="${esc(fb)}" target="_blank" rel="noopener nofollow">${esc(fb.replace(/^https:\/\/(www\.|m\.)?/, ''))}</a>` : esc(r.scammer_facebook || ''))}
          ${field('เบอร์โทร', esc(r.scammer_phone || ''), true)}
          ${field('บัญชีธนาคาร / พร้อมเพย์', esc(r.scammer_bank || ''), true)}
          ${field('มูลค่าความเสียหาย', r.amount ? esc(fmtBaht(r.amount)) : '')}
        </div>
      </section>

      <section class="sr-sec">
        <h4>รายละเอียดเหตุการณ์</h4>
        <p class="sr-body">${esc(r.body)}</p>
      </section>

      ${imgs.length ? `<section class="sr-sec">
        <h4>หลักฐานประกอบ (${imgs.length})</h4>
        <div class="fr-imgs">${imgs.map((u, i) => `<button type="button" class="fr-img" data-i="${i}" aria-label="ดูหลักฐานรูปที่ ${i + 1}"><img src="${esc(u)}" alt="รูปหลักฐาน" loading="lazy"></button>`).join('')}</div>
      </section>` : ''}

      ${r.admin_note ? `<section class="sr-sec sr-note">
        <h4><i class="ph-fill ph-shield-check"></i>ผลการตรวจสอบจากแอดมิน</h4>
        <p>${esc(r.admin_note)}</p>
        ${r.updated_at ? `<small>อัปเดต ${esc(fmtDate(r.updated_at))}</small>` : ''}
      </section>` : ''}

      <footer class="sr-file-foot">
        <span>ผู้แจ้ง <a href="#profile/${esc(r.reporter_id)}">${esc(nameOf(r.reporter))}</a></span>
        <span>วันที่แจ้ง ${esc(fmtDate(r.created_at))}</span>
        ${mine || staff ? `<button type="button" class="mb-link sr-del" id="sr-del"><i class="ph ph-trash"></i>ลบเคสนี้</button>` : ''}
      </footer>
    </article>

    <section class="sr-appeal">
      <h4><i class="ph-fill ph-scales"></i>สิทธิ์การชี้แจงของผู้ถูกแจ้ง</h4>
      <p>หากคุณคือบุคคลในเคสนี้ และข้อมูลไม่ถูกต้อง ได้ส่งสินค้าหรือคืนเงินแล้ว หรือตกลงกันได้แล้ว คุณมีสิทธิ์ชี้แจงพร้อมแนบหลักฐาน แอดมินจะพิจารณาและปรับสถานะเคส หรือลบเคสออกจากระบบ</p>
      <div class="sc-intro-actions">
        <button type="button" class="btn primary sc-apply-btn" id="sr-appeal"><i class="ph-fill ph-chat-circle-text"></i>ติดต่อแอดมินเพื่อชี้แจง</button>
        <a class="btn ghost sc-apply-btn" href="${ADMIN_FB}" target="_blank" rel="noopener"><i class="ph-fill ph-facebook-logo"></i>ทักแอดมินทางเพจ</a>
      </div>
    </section>

    ${staff ? `
    <div class="stats-form sr-admin">
      <label>แอดมิน: สถานะเคส</label>
      <select id="sr-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${r.status === k ? ' selected' : ''}>${v.name}</option>`).join('')}</select>
      <div class="field" style="margin-top:10px">
        <textarea id="sr-note" rows="3" maxlength="1000" placeholder="ผลการตรวจสอบที่ทุกคนเห็น เช่น ผลการชี้แจง หรือเหตุผลที่ยืนยัน">${esc(r.admin_note || '')}</textarea>
      </div>
      <div class="submit-row"><button type="button" class="btn primary" id="sr-save" style="flex:1">บันทึกสถานะ</button></div>
    </div>` : ''}`;

  $('#sr-back').addEventListener('click', () => window.go('credit/scam'));
  $('#sr-appeal').addEventListener('click', () => openAppeal(r));
  root.querySelectorAll('.sr-file .fr-img').forEach(b => b.addEventListener('click', () => {
    if (window.ldLightbox) window.ldLightbox(imgs, +b.dataset.i); else window.open(imgs[+b.dataset.i], '_blank', 'noopener');
  }));
  const del = $('#sr-del');
  if (del) del.addEventListener('click', () => confirmBox('ลบเคสนี้?', 'ลบแล้วกู้คืนไม่ได้', async () => {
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
    <h3>ยื่นเรื่องแจ้งคนโกง</h3>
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
      <div class="modal-actions"><button type="submit" class="btn sr-btn-red" id="sr-submit" style="flex:1">ยื่นเรื่อง</button></div>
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
      btn.disabled = false; btn.textContent = 'ยื่นเรื่อง';
    }
  });
}

/* seller-credit.js เรียกเมื่อเปิด #credit/scam หรือ #credit/<id> */
window.ldScam = {
  handles: arg => arg === 'scam' || UUID.test(arg || ''),
  show: (root, arg) => (arg === 'scam' ? showList(root) : showDetail(root, arg)),
};
})();
