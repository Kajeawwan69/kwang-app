/* แท็บแจ้งข้อเสนอแนะ: สมาชิกส่งข้อความถึงแอดมิน / แอดมินดูกล่องข้อความ
   สิทธิ์ทั้งหมดบังคับที่ฐานข้อมูล (sql/feedback.sql) */
(() => {
'use strict';

const sb = window.sb;
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = msg => window.ldToast && window.ldToast(msg);
const fmtDate = iso => {
  try { return new Date(iso).toLocaleString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
};
const CATS = ['ข้อเสนอแนะ', 'แจ้งปัญหาการใช้งาน', 'แจ้งผู้ใช้ที่น่าสงสัย', 'อื่นๆ'];

function rowHTML(f, staff) {
  const done = f.status === 'จัดการแล้ว';
  const who = staff && f.sender
    ? `<a href="#profile/${esc(f.user_id)}">${esc(f.sender.display_name || f.sender.username || 'สมาชิก')}</a> · `
    : '';
  return `
    <div class="fb-item${done ? ' fb-done' : ''}">
      <div class="fb-item-head">
        <span class="fb-cat">${esc(f.category)}</span>
        <span class="fb-meta">${who}${esc(fmtDate(f.created_at))}</span>
        <span class="fb-status">${done ? '<i class="ph-fill ph-check-circle"></i>จัดการแล้ว' : 'ใหม่'}</span>
      </div>
      <p class="fb-msg">${esc(f.message)}</p>
      ${staff ? `<button type="button" class="btn ghost fb-toggle" data-id="${esc(f.id)}" data-next="${done ? 'ใหม่' : 'จัดการแล้ว'}">${done ? 'ย้ายกลับเป็นใหม่' : 'ทำเครื่องหมายว่าจัดการแล้ว'}</button>` : ''}
    </div>`;
}

/* วันที่ในโหมดภาษาอังกฤษ: '19 ธ.ค. 2569' -> '19 Dec 2026' */
const TH_MON = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const EN_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function clDate(d) {
  if (window.LD_LANG !== 'en') return d;
  const m = String(d).match(/^(\d+) (\S+) (\d{4})$/);
  const i = m ? TH_MON.indexOf(m[2]) : -1;
  return i < 0 ? d : `${m[1]} ${EN_MON[i]} ${m[3] - 543}`;
}

/* สรุปการอัปเดตแต่ละเวอร์ชัน: เวอร์ชันล่าสุดเปิดไว้ อันเก่ากดดูได้ */
function changelogHTML() {
  const log = window.LD_CHANGELOG || [];
  if (!log.length) return '';
  const block = (c, latest) => {
    const head = `<b>เวอร์ชัน ${esc(c.v)}</b><span>${esc(clDate(c.date))}</span>${latest ? '<em>ล่าสุด</em>' : ''}`;
    // ไม่มีรายละเอียด: แสดงแค่หัวเวอร์ชัน กดเปิดไม่ได้
    if (!c.items.length) return `<div class="cl-ver"><div class="cl-head">${head}</div></div>`;
    return `
    <details class="cl-ver"${latest ? ' open' : ''}>
      <summary>${head}</summary>
      <ul>${c.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
    </details>`;
  };
  return `<h2 class="fb-h2"><i class="ph-fill ph-sparkle"></i> อัปเดตเว็บ</h2>
    <div class="cl-list">${log.map((c, i) => block(c, i === 0)).join('')}</div>`;
}

async function render() {
  const root = $('#feedback-root');
  const p = window.getCurrentProfile && window.getCurrentProfile();
  const head = `
    <div class="au-head"><div><div class="au-eyebrow">Feedback</div><h1 class="au-h1">แจ้งข้อเสนอแนะ</h1></div></div>`;
  if (!p) {
    root.innerHTML = head + `<div class="mb-empty"><i class="ph-fill ph-chat-centered-text"></i>
      <p>อยากให้เว็บมีอะไรเพิ่ม เจอปัญหา หรือเจอคนน่าสงสัย บอกแอดมินได้ที่นี่ครับ<br>เข้าสู่ระบบก่อนส่ง เพื่อให้แอดมินติดต่อกลับได้</p>
      <button type="button" class="btn primary" id="fb-login">เข้าสู่ระบบด้วย Gmail</button></div>` + changelogHTML();
    $('#fb-login').addEventListener('click', () => window.openAuthModal('login'));
    return;
  }
  const staff = ['admin', 'moderator'].includes(p.role);
  root.innerHTML = head + `
    <form class="fb-form" id="fb-form">
      <label for="fb-cat">เรื่อง</label>
      <select id="fb-cat">${CATS.map(c => `<option>${c}</option>`).join('')}</select>
      <label for="fb-msg">รายละเอียด</label>
      <textarea id="fb-msg" rows="5" maxlength="1000" required placeholder="เล่าให้แอดมินฟังได้เลย ถ้าแจ้งคนน่าสงสัย ใส่ชื่อหรือรหัส TWB ด้วยครับ"></textarea>
      <div class="fb-foot"><span id="fb-count">0/1000</span><button type="submit" class="btn primary" id="fb-send">ส่งถึงแอดมิน</button></div>
    </form>
    <h2 class="fb-h2">${staff ? 'กล่องข้อความทั้งหมด (แอดมิน)' : 'ข้อความที่คุณเคยส่ง'}</h2>
    <div id="fb-list"><div class="skel skel-row"></div></div>
    ${changelogHTML()}`;

  const msg = $('#fb-msg');
  msg.addEventListener('input', () => { $('#fb-count').textContent = `${msg.value.length}/1000`; });
  $('#fb-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#fb-send'); btn.disabled = true;
    const { error } = await sb.rpc('submit_feedback', { p_category: $('#fb-cat').value, p_message: msg.value });
    btn.disabled = false;
    if (error) { toast(error.message); return; }
    toast('ส่งถึงแอดมินแล้ว ขอบคุณครับ');
    msg.value = ''; $('#fb-count').textContent = '0/1000';
    loadList(staff);
  });
  loadList(staff);
}

async function loadList(staff) {
  const list = $('#fb-list');
  if (!list) return;
  const sel = staff ? '*, sender:profiles!feedback_user_id_fkey(display_name, username)' : '*';
  const { data, error } = await sb.from('feedback').select(sel).order('created_at', { ascending: false }).limit(200);
  if (error) { list.innerHTML = `<div class="mb-empty"><p>โหลดไม่สำเร็จ: ${esc(error.message)}</p></div>`; return; }
  if (!data.length) { list.innerHTML = `<p class="pf-none">${staff ? 'ยังไม่มีข้อความ' : 'ยังไม่เคยส่ง'}</p>`; return; }
  /* แอดมินเห็นอันใหม่ก่อน */
  const rows = staff ? [...data].sort((a, b) => (a.status === 'ใหม่' ? 0 : 1) - (b.status === 'ใหม่' ? 0 : 1)) : data;
  list.innerHTML = rows.map(f => rowHTML(f, staff)).join('');
  list.querySelectorAll('.fb-toggle').forEach(btn => btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { error: err } = await sb.rpc('set_feedback_status', { p_id: btn.dataset.id, p_status: btn.dataset.next });
    if (err) { btn.disabled = false; toast(err.message); return; }
    loadList(staff);
  }));
}

window.addEventListener('tab-shown', e => { if (e.detail.tab === 'feedback') render(); });
window.addEventListener('profile-updated', () => { if (location.hash.startsWith('#feedback')) render(); });
})();
