/* ระงับบัญชี + หน้ารายงานผู้ที่น่าสงสัย (#suspects เฉพาะแอดมิน/ผู้ดูแล)
   สิทธิ์และการกันบัญชีที่ถูกระงับบังคับที่ฐานข้อมูล (sql/account_suspension.sql)
   ระบบแค่รวบรวมสัญญาณให้ตรวจ ไม่ระงับใครเอง */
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
const safeUrl = u => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
const fmtDate = iso => {
  try { return new Date(iso).toLocaleString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
};
const avatarHTML = p => (safeUrl(p.avatar_url) ? `<img src="${esc(p.avatar_url)}" alt="" loading="lazy">` : `<span>${esc(nameOf(p).slice(0, 1).toUpperCase())}</span>`);

/* ---------- สัญญาณ (code มาจาก admin_suspects) ---------- */
const spanText = secs => (secs < 60 ? `${secs} วินาที` : `${Math.floor(secs / 60)} นาที`);
const SIGNALS = {
  scam: ['ph-siren', v => `Facebook หรือเบอร์ตรงกับ<a href="#credit/${esc(v)}">โพสต์แจ้งเตือนคนโกง</a>`],
  bad_fb: ['ph-link-break', v => `ลิงก์ Facebook ไม่ใช่ของ Facebook: <q>${esc(v)}</q>`],
  dup_fb: ['ph-users', v => `ใช้ลิงก์ Facebook เดียวกัน ${+v} บัญชี`],
  fast_bid: ['ph-timer', v => `บิดครั้งแรกหลังสมัครแค่ ${spanText(+v)}`],
  cap_bid: ['ph-trend-up', v => `บิดเต็มเพดานต่อครั้งในวันแรก ${+v} ครั้ง`],
  one_seller: ['ph-arrows-clockwise', v => `บิด ${+v} ครั้งกับผู้ขายคนเดียว และไม่เคยชนะ`],
  no_contact: ['ph-phone-slash', () => 'ไม่ได้ใส่ Line และจังหวัด'],
  was_suspended: ['ph-clock-counter-clockwise', v => `เคยถูกระงับมาแล้ว ${+v} ครั้ง`],
};
const signalHTML = s => {
  const d = SIGNALS[s.code];
  return d ? `<li><i class="ph-fill ${d[0]}"></i><span>${d[1](s.val)}</span></li>` : '';
};

/* ---------- หน้ารายงาน ---------- */
const TABS = [['open', 'รอตรวจ'], ['suspended', 'ระงับอยู่'], ['checked', 'ตรวจแล้ว']];
const EMPTY = { open: 'ไม่มีบัญชีน่าสงสัยที่รอตรวจ', suspended: 'ยังไม่มีบัญชีที่ถูกระงับ', checked: 'ยังไม่มีบัญชีที่ตรวจแล้ว' };
const view = { tab: 'open', rows: [], shown: false };
const groupOf = r => (r.suspended_at ? 'suspended' : r.checked_at ? 'checked' : 'open');

function cardHTML(r) {
  const g = groupOf(r);
  const fb = safeUrl(r.facebook_url);
  const badge = g === 'suspended' ? '<span class="sp-badge sp-badge-off">ระงับอยู่</span>'
    : r.score >= 5 ? '<span class="sp-badge sp-badge-high">ควรตรวจก่อน</span>' : '<span class="sp-badge">น่าสงสัย</span>';
  const facts = [`<span>สมัคร</span> ${fmtDate(r.created_at)}`, `บิด ${r.bids} ครั้ง ใน ${r.auctions} รายการ`, `ชนะ ${r.wins} ครั้ง`];
  if (r.last_bid) facts.push(`<span>บิดล่าสุด</span> ${fmtDate(r.last_bid)}`);
  return `
  <article class="sp-card" data-id="${esc(r.id)}">
    <div class="sp-head">
      <a class="sp-av" href="#profile/${esc(r.id)}" aria-hidden="true" tabindex="-1">${avatarHTML(r)}</a>
      <div class="sp-who"><a href="#profile/${esc(r.id)}" data-no-tr>${esc(nameOf(r))}</a>
        <small>${r.page_name ? `<span data-no-tr>${esc(r.page_name)}</span>` : 'ไม่ได้ใส่ชื่อเพจ'}</small></div>
      ${badge}
    </div>
    ${r.suspended_at ? `<div class="sp-reason"><b>เหตุผลที่ระงับ</b><p data-no-tr>${esc(r.suspend_reason)}</p>
      <small><span>${fmtDate(r.suspended_at)}</span>${r.suspended_by ? ` · <span data-no-tr>${esc(r.suspended_by)}</span>` : ''}${r.removed_bids ? ` · <span>ลบบิดไป ${r.removed_bids} ครั้ง</span>` : ''}</small></div>` : ''}
    ${r.signals.length ? `<ul class="sp-sig">${r.signals.map(signalHTML).join('')}</ul>` : ''}
    <div class="sp-facts">${facts.map(f => `<span>${f}</span>`).join('')}${r.twb_code ? `<span class="sp-ok"><span>รหัส</span> ${esc(r.twb_code)}</span>` : ''}${r.live_bids ? `<span class="sp-live">มีบิดในประมูลที่ยังเปิดอยู่ ${r.live_bids} ครั้ง</span>` : ''}</div>
    <div class="sp-acts">
      <a class="btn ghost" href="#profile/${esc(r.id)}">ดูโปรไฟล์</a>
      ${fb ? `<a class="btn ghost" href="${esc(fb)}" target="_blank" rel="noopener nofollow">เปิดลิงก์ที่ใส่ไว้</a>` : ''}
      ${g === 'open' ? '<button type="button" class="btn ghost" data-act="ok">ไม่มีปัญหา</button>' : ''}
      ${g === 'checked' ? '<button type="button" class="btn ghost" data-act="recheck">ย้ายกลับไปรอตรวจ</button>' : ''}
      ${g === 'suspended' ? '<button type="button" class="btn ghost" data-act="lift">ปลดระงับ</button>'
        : '<button type="button" class="btn danger" data-act="suspend">ระงับบัญชี</button>'}
    </div>
  </article>`;
}

function renderRows() {
  const box = $('#sp-body');
  if (!box) return;
  const count = k => view.rows.filter(r => groupOf(r) === k).length;
  const rows = view.rows.filter(r => groupOf(r) === view.tab);
  box.innerHTML = `
    <div class="pf-tabs" role="tablist">${TABS.map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${view.tab === k}" class="pf-tab${view.tab === k ? ' on' : ''}" data-t="${k}"><span>${l}</span> <span>(${count(k)})</span></button>`).join('')}</div>
    ${rows.length ? rows.map(cardHTML).join('') : `<p class="pf-none">${EMPTY[view.tab]}</p>`}`;
  box.querySelectorAll('.pf-tab').forEach(b => b.addEventListener('click', () => { view.tab = b.dataset.t; renderRows(); }));
  box.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async () => {
    const r = view.rows.find(x => x.id === b.closest('.sp-card').dataset.id);
    const act = b.dataset.act;
    if (act === 'suspend') return openSuspend(r, load);
    if (act === 'lift') return lift(r, b, load);
    b.disabled = true;
    const { error } = await sb.rpc('admin_check_suspect', { p_user: r.id, p_signals: r.signals.map(s => s.code), p_ok: act === 'ok' });
    if (error) { b.disabled = false; toast(error.message); return; }
    toast(act === 'ok' ? 'ย้ายไปแท็บตรวจแล้ว' : 'ย้ายกลับไปรอตรวจแล้ว');
    load();
  }));
}

async function load() {
  const { data, error } = await sb.rpc('admin_suspects');
  const box = $('#sp-body');
  if (!box) return;
  if (error) { box.innerHTML = `<p class="pf-none">โหลดไม่สำเร็จ: ${esc(error.message)}</p>`; return; }
  view.rows = data || [];
  renderRows();
}

function show() {
  const root = $('#suspects-root');
  if (!isStaff()) {
    root.innerHTML = '<p class="pf-none" style="margin-top:20px">หน้านี้สำหรับแอดมินเท่านั้น</p>';
    return;
  }
  root.innerHTML = `
    <button type="button" class="mb-back" id="sp-back"><i class="ph ph-arrow-left"></i>ย้อนกลับ</button>
    <div class="au-head" style="margin-top:6px"><div><h1 class="au-h1">ผู้ที่น่าสงสัย</h1></div></div>
    <p class="sp-intro">ระบบรวบรวมบัญชีที่มีพฤติกรรมผิดปกติมาให้ตรวจ ยังไม่ได้แปลว่าผิด และไม่มีใครถูกระงับจนกว่าคุณจะกดเอง</p>
    <div id="sp-body"><div class="skel" style="height:180px"></div></div>`;
  $('#sp-back').addEventListener('click', () => window.go('profile'));
  load();
}

/* ---------- ระงับ / ปลดระงับ ---------- */
async function openSuspend(p, done) {
  const { data } = await sb.from('auction_bids').select('id, auction:auctions!inner(ends_at, cancelled)')
    .eq('bidder_id', p.id).eq('auction.cancelled', false).gt('auction.ends_at', new Date().toISOString());
  const live = (data || []).length;
  const slot = $('#modal-slot');
  const close = () => { slot.innerHTML = ''; };
  slot.innerHTML = `
  <div class="modal-overlay" id="sp-overlay">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="sp-title">
      <button type="button" class="close" id="sp-close" aria-label="ปิด">&times;</button>
      <h3 id="sp-title"><span>ระงับบัญชี</span> <span data-no-tr>${esc(nameOf(p))}</span></h3>
      <p class="sub">คนนี้จะใช้งานเว็บไม่ได้เลย เข้ามาจะเห็นแค่หน้าแจ้งว่าถูกระงับ พร้อม QR LINE ให้ติดต่อแอดมิน ปลดระงับได้ทุกเมื่อ</p>
      <form id="sp-form">
        <label for="sp-why">เหตุผล (เจ้าของบัญชีจะเห็นข้อความนี้)</label>
        <textarea id="sp-why" class="sp-why" rows="3" minlength="3" maxlength="500" required></textarea>
        ${live ? `<label class="sp-check"><input type="checkbox" id="sp-bids" checked>
          <span><b>ลบบิด ${live} ครั้งในประมูลที่ยังเปิดอยู่</b><small>ราคาและผู้นำจะย้อนกลับตามบิดที่เหลือ บิดที่ลบแล้วจะไม่กลับมาเมื่อปลดระงับ</small></span></label>` : ''}
        <div class="err" id="sp-err"></div>
        <div class="modal-actions"><button type="button" class="btn ghost" id="sp-cancel">ยกเลิก</button>
          <button type="submit" class="btn sr-btn-red" id="sp-go">ระงับบัญชี</button></div>
      </form>
    </div>
  </div>`;
  $('#sp-close').addEventListener('click', close);
  $('#sp-cancel').addEventListener('click', close);
  $('#sp-overlay').addEventListener('click', e => { if (e.target.id === 'sp-overlay') close(); });
  $('#sp-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#sp-go'); btn.disabled = true;
    const { data: removed, error } = await sb.rpc('admin_suspend_user', {
      p_user: p.id, p_reason: $('#sp-why').value, p_remove_bids: !!($('#sp-bids') && $('#sp-bids').checked),
    });
    if (error) { $('#sp-err').textContent = error.message; btn.disabled = false; return; }
    close();
    toast(removed ? `ระงับบัญชีแล้ว และลบบิด ${removed} ครั้ง` : 'ระงับบัญชีแล้ว');
    done();
  });
}

async function lift(p, btn, done) {
  if (!window.confirm(`ปลดระงับบัญชี "${nameOf(p)}"?`)) return;
  btn.disabled = true;
  const { error } = await sb.rpc('admin_unsuspend_user', { p_user: p.id });
  if (error) { btn.disabled = false; toast(error.message); return; }
  toast('ปลดระงับแล้ว');
  done();
}

/* กล่องแอดมินในหน้าโปรไฟล์ของสมาชิก (auctions.js เรียก) */
window.ldModBox = async (el, p) => {
  if (!isStaff() || ['admin', 'moderator'].includes(p.role)) return;
  const { data, error } = await sb.from('account_suspensions').select('reason, created_at').eq('user_id', p.id).is('lifted_at', null).maybeSingle();
  if (error || !el.isConnected) return;
  const again = () => window.ldModBox(el, p);
  el.innerHTML = `<div class="sp-mod${data ? ' on' : ''}"><i class="ph-fill ph-shield-warning"></i>
    <span>${data ? `<b>บัญชีนี้ถูกระงับอยู่</b><small data-no-tr>${esc(data.reason)}</small>` : '<b>สำหรับแอดมิน</b><small>สมาชิกคนอื่นไม่เห็นกล่องนี้</small>'}</span>
    <button type="button" class="btn ${data ? 'ghost' : 'danger'}">${data ? 'ปลดระงับ' : 'ระงับบัญชี'}</button></div>`;
  const btn = el.querySelector('button');
  btn.addEventListener('click', () => (data ? lift(p, btn, again) : openSuspend(p, again)));
};

/* บัญชีที่ถูกระงับ: ปิดทั้งหน้าเว็บ เหลือแค่ช่องทางติดต่อแอดมิน
   community.js เรียกก่อนวาดหน้าทุกครั้งที่โหลดผู้ใช้ แต่ถามฐานข้อมูลครั้งเดียวต่อการเข้าเว็บ (จำผลว่าปกติไว้ในแท็บ 1 ชั่วโมง)
   ถ้าถูกระงับระหว่างใช้งาน จะเห็นหน้านี้ตอนบิดหรือโพสต์ไม่ผ่าน (ldToast) หรือเข้าเว็บครั้งถัดไป
   (ถึงข้ามหน้านี้ไปได้ ฐานข้อมูลก็ยังไม่ให้บิดหรือโพสต์) */
const ADMIN_LINE = 'https://line.me/ti/p/SIuKb2Al8O';
const LOCK_KEY = 'ld-lock-ok', LOCK_TTL = 3600 * 1000;
const knownOk = id => {
  try { const c = JSON.parse(sessionStorage.getItem(LOCK_KEY)); return !!c && c.id === id && Date.now() - c.at < LOCK_TTL; }
  catch { return false; }
};
function setLock(reason) {
  const old = $('#sp-lock');
  if (old) old.remove();
  document.body.classList.toggle('sp-locked', reason != null);
  document.querySelectorAll('.topnav, .world-shell, #modal-slot').forEach(el => { el.inert = reason != null; });
  if (reason == null) return;
  const d = document.createElement('div');
  d.id = 'sp-lock'; d.className = 'sp-lock';
  d.setAttribute('role', 'alertdialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'sp-lock-t');
  d.innerHTML = `<div class="sp-lock-box">
    <i class="ph-fill ph-prohibit"></i>
    <h1 id="sp-lock-t">บัญชีของคุณถูกระงับ</h1>
    <p>ใช้งานเว็บไม่ได้จนกว่าแอดมินจะปลดระงับ กรุณาติดต่อแอดมินทาง LINE</p>
    <div class="sp-lock-why"><small>เหตุผล</small><span data-no-tr>${esc(reason)}</span></div>
    <img src="img/admin-line-qr.png" width="200" height="200" alt="QR code LINE ของแอดมิน">
    <a class="sp-lock-line" href="${ADMIN_LINE}" target="_blank" rel="noopener">ติดต่อแอดมินทาง LINE</a>
    <button type="button" class="sp-lock-out">ออกจากระบบ</button>
  </div>`;
  document.body.appendChild(d);
  d.querySelector('.sp-lock-out').addEventListener('click', () => window.ldLogout());
  d.querySelector('.sp-lock-line').focus({ preventScroll: true });
}
async function checkLock(force) {
  const p = me();
  if (!p) { setLock(null); return; }
  if (!force && knownOk(p.id)) { if ($('#sp-lock')) setLock(null); return; }
  const { data, error } = await sb.from('account_suspensions').select('reason').eq('user_id', p.id).is('lifted_at', null).maybeSingle();
  if (error || !me() || me().id !== p.id) return;
  try {
    if (data) sessionStorage.removeItem(LOCK_KEY);
    else sessionStorage.setItem(LOCK_KEY, JSON.stringify({ id: p.id, at: Date.now() }));
  } catch {}
  if (data ? !$('#sp-lock') : $('#sp-lock')) setLock(data ? data.reason : null);
}
window.ldCheckLock = checkLock;
/* คนที่ติดหน้าระงับอยู่ กลับมาที่แท็บแล้วเช็กใหม่ เผื่อแอดมินปลดให้แล้ว */
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#sp-lock')) checkLock(true); });

window.addEventListener('tab-shown', e => { view.shown = e.detail.tab === 'suspects'; if (view.shown) show(); });
window.addEventListener('profile-updated', () => { if (view.shown) show(); });
})();
