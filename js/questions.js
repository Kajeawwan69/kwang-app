/* ถาม-ตอบใต้ประมูลและโพสต์ขาย ทุกคนเห็นคำถามและคำตอบ
   กติกาบังคับที่ฐานข้อมูล (sql/item_questions.sql): ask_question / answer_question / delete_question
   ไม่ดึงข้อมูลซ้ำเอง (ประหยัดโควตา) โหลดตอนเปิดรายการ และหลังส่ง/ตอบ/ลบ */
(() => {
'use strict';

const sb = window.sb;
const { esc, nameOf, avatarHTML, fmtDate } = window.ldAu;
const toast = msg => window.ldToast(msg);
const me = () => window.getCurrentProfile();
const isStaff = p => !!p && ['admin', 'moderator'].includes(p.role);
const PAGE = 20, Q_MAX = 500, A_MAX = 1000;
const COLS = 'id, question, created_at, answer, answered_at, answer_edited_at, asker_id, asker:profiles!item_questions_asker_id_fkey(id, username, display_name, avatar_url)';

/* ข้อความที่พิมพ์ค้างไว้ เก็บไว้ตอนหน้าถูกวาดใหม่ (key = id รายการ หรือ id คำถาม) */
const drafts = new Map();
let view = null;   /* { el, kind, id, sellerId, open, userId, rows, total, limit, answering } */
let jumpTo = null; /* กดมาจากแจ้งเตือน: โหลดเสร็จแล้วเลื่อนลงมาที่ช่องนี้ */

function rowHTML(q) {
  const p = me();
  const seller = !!p && p.id === view.sellerId;
  const canDel = !!p && ((q.asker_id === p.id && !q.answer) || isStaff(p));
  const form = seller && view.answering === q.id;
  return `<li class="qa-item" data-id="${esc(q.id)}">
    <span class="au-av">${avatarHTML(q.asker)}</span>
    <div class="qa-mid">
      <div class="qa-head"><a class="au-plink" href="#profile/${esc(q.asker_id)}" data-no-tr>${esc(nameOf(q.asker))}</a><small>${fmtDate(q.created_at)}</small>
        ${canDel ? '<button type="button" class="fr-icon-btn qa-del" aria-label="ลบคำถามนี้"><i class="ph ph-trash"></i></button>' : ''}</div>
      <p class="qa-text" data-no-tr>${esc(q.question)}</p>
      ${q.answer && !form ? `<div class="qa-answer"><div class="qa-head"><b><i class="ph-fill ph-seal-check"></i> <span>ผู้ขายตอบ</span></b><small>${fmtDate(q.answered_at)}</small>${q.answer_edited_at ? '<small>แก้ไขแล้ว</small>' : ''}
        ${seller ? '<button type="button" class="mb-link qa-reply">แก้คำตอบ</button>' : ''}</div>
        <p class="qa-text" data-no-tr>${esc(q.answer)}</p></div>` : ''}
      ${!q.answer && !form ? (seller ? '<button type="button" class="btn primary qa-reply">ตอบคำถามนี้</button>' : '<small class="qa-wait">รอผู้ขายตอบ</small>') : ''}
      ${form ? `<form class="qa-form qa-answer-form">
        <textarea rows="3" maxlength="${A_MAX}" required aria-label="คำตอบ" placeholder="พิมพ์คำตอบ ทุกคนที่เปิดรายการนี้จะเห็น"></textarea>
        <div class="qa-foot"><button type="button" class="btn ghost qa-cancel">ยกเลิก</button><button type="submit" class="btn primary">${q.answer ? 'บันทึกคำตอบ' : 'ส่งคำตอบ'}</button></div></form>` : ''}
    </div></li>`;
}

function askHTML() {
  const p = me();
  if (p && p.id === view.sellerId) return '';
  if (!view.open) return '<p class="qa-none">รายการนี้ปิดแล้ว ถามเพิ่มไม่ได้</p>';
  if (!p) return '<button type="button" class="btn primary" id="qa-login">เข้าสู่ระบบเพื่อถามผู้ขาย</button>';
  return `<form class="qa-form" id="qa-ask">
    <textarea id="qa-q" rows="2" maxlength="${Q_MAX}" required aria-label="คำถามถึงผู้ขาย" placeholder="ถามผู้ขาย เช่น ขนาด อายุ ค่าส่ง"></textarea>
    <div class="qa-foot"><small>ทุกคนเห็นคำถามและคำตอบ อย่าใส่เบอร์โทรหรือที่อยู่</small><button type="submit" class="btn primary">ส่งคำถาม</button></div></form>`;
}

function draw() {
  const { el, rows, total } = view;
  const p = me();
  const seller = !!p && p.id === view.sellerId;
  el.innerHTML = `<section class="au-box qa-box"><h2>ถาม-ตอบกับผู้ขาย${total ? ` (${total})` : ''}</h2>
    ${askHTML()}
    ${rows.length ? `<ul class="qa-list">${rows.map(rowHTML).join('')}</ul>`
      : seller || view.open ? `<p class="qa-none">${seller ? 'ยังไม่มีคนถาม' : 'ยังไม่มีคำถาม ถามเป็นคนแรกได้เลย'}</p>` : ''}
    ${rows.length < total ? '<button type="button" class="btn ghost qa-more">ดูคำถามเพิ่ม</button>' : ''}</section>`;
  bind();
}

/* ผูกกล่องข้อความกับข้อความค้าง แล้วส่งผ่าน rpc */
function bindForm(form, key, start, send) {
  const ta = form.querySelector('textarea');
  ta.value = drafts.get(key) ?? start;
  ta.addEventListener('input', () => drafts.set(key, ta.value));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    let error;
    try { ({ error } = await send(text)); } catch (err) { error = err; }
    if (error) { toast(error.message); btn.disabled = false; return; }
    drafts.delete(key);
  });
  return ta;
}

function bind() {
  const v = view, { el } = v;
  const login = el.querySelector('#qa-login');
  if (login) login.addEventListener('click', () => window.openAuthModal('login'));
  const ask = el.querySelector('#qa-ask');
  if (ask) bindForm(ask, v.id, '', async text => {
    const res = await sb.rpc('ask_question', { p_kind: v.kind, p_item: v.id, p_question: text });
    if (!res.error) { drafts.delete(v.id); toast('ส่งคำถามแล้ว ผู้ขายจะเห็นในแจ้งเตือน'); await load(v); }
    return res;
  });
  const more = el.querySelector('.qa-more');
  if (more) more.addEventListener('click', () => { more.disabled = true; v.limit += PAGE; load(v); });
  el.querySelectorAll('.qa-item').forEach(li => {
    const q = v.rows.find(r => r.id === li.dataset.id);
    const on = (sel, fn) => { const b = li.querySelector(sel); if (b) b.addEventListener('click', fn); };
    on('.qa-reply', () => {
      v.answering = q.id; draw();
      const ta = v.el.querySelector('.qa-answer-form textarea'); if (ta) ta.focus();
    });
    on('.qa-cancel', () => { drafts.delete(q.id); v.answering = null; draw(); });
    on('.qa-del', async () => {
      if (!window.confirm('ลบคำถามนี้? ลบแล้วกู้คืนไม่ได้')) return;
      const { error } = await sb.rpc('delete_question', { p_id: q.id });
      toast(error ? error.message : 'ลบแล้ว');
      if (!error) { window.ldAu.expireList(); load(v); }
    });
    const form = li.querySelector('.qa-answer-form');
    if (form) bindForm(form, q.id, q.answer || '', async text => {
      const res = await sb.rpc('answer_question', { p_id: q.id, p_answer: text });
      if (!res.error) { drafts.delete(q.id); v.answering = null; window.ldAu.expireList(); toast('ส่งคำตอบแล้ว'); await load(v); }
      return res;
    });
  });
}

async function load(v) {
  const { data, error, count } = await sb.from('item_questions').select(COLS, { count: 'exact' })
    .eq(v.kind === 'auction' ? 'auction_id' : 'listing_id', v.id)
    .order('created_at', { ascending: false }).order('id').range(0, v.limit - 1);
  if (view !== v || !v.el.isConnected) return; /* เปลี่ยนไปดูรายการอื่นแล้ว */
  if (error) {
    v.el.innerHTML = '<section class="au-box qa-box"><h2>ถาม-ตอบกับผู้ขาย</h2><p class="qa-none">โหลดคำถามไม่สำเร็จ</p><button type="button" class="btn ghost qa-retry">ลองใหม่</button></section>';
    v.el.querySelector('.qa-retry').addEventListener('click', () => load(v));
    return;
  }
  v.rows = data || []; v.total = count || 0; v.loaded = true;
  draw();
  const p = me();
  if (p) window.ldAu.markSeen(v.rows.filter(q => q.asker_id === p.id && q.answer).map(answerKey));
  if (jumpTo === v.id) { jumpTo = null; v.el.scrollIntoView({ block: 'start' }); }
}

/* เรียกทุกครั้งที่หน้ารายการถูกวาด: รายการเดิมในกล่องเดิมจะไม่โหลดซ้ำ วาดใหม่เฉพาะตอนล็อกอิน/ออก หรือรายการเพิ่งปิด */
function mount(el, item) {
  const p = me(), userId = p ? p.id : null;
  if (view && view.el === el && view.id === item.id) {
    if (view.open === item.open && view.userId === userId) return;
    Object.assign(view, { open: item.open, userId });
    if (view.loaded) draw();
    return;
  }
  view = { el, ...item, userId, rows: [], total: 0, limit: PAGE, answering: null, loaded: false };
  el.innerHTML = '<div class="skel" style="height:120px"></div>';
  load(view);
}

/* ---------- แจ้งเตือน (แสดงรวมกับแจ้งเตือนประมูล) ---------- */
const answerKey = q => `answer:${q.id}`;

async function loadNotes(userId) {
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const cols = 'id, auction_id, listing_id, created_at, auction:auctions(title), listing:listings(title)';
  const [asked, answered] = await Promise.all([
    sb.from('item_questions').select(cols).eq('seller_id', userId).is('answer', null).gte('created_at', since).order('created_at', { ascending: false }).limit(100),
    sb.from('item_questions').select(cols).eq('asker_id', userId).gte('answered_at', since).order('answered_at', { ascending: false }).limit(50),
  ]);
  const link = q => ({ id: q.auction_id || q.listing_id, href: q.auction_id ? `auction/${q.auction_id}` : `market/${q.listing_id}`,
    title: (q.auction || q.listing || {}).title || '' });
  const out = [], groups = new Map();
  /* ผู้ขาย: รวมเป็นแถวเดียวต่อรายการ มีคำถามใหม่เข้ามาจะเตือนอีก */
  for (const q of asked.data || []) {
    const l = link(q), g = groups.get(l.id);
    if (g) { g.n++; continue; }
    groups.set(l.id, { ...l, n: 1, key: `ask:${q.id}` });
  }
  for (const g of groups.values()) out.push({ ...g, qa: true, type: 'ask', icon: 'ph-chat-circle-dots', text: `มี ${g.n} คำถามรอคุณตอบใน "${g.title}"` });
  for (const q of answered.data || []) out.push({ ...link(q), qa: true, key: answerKey(q), type: 'answer', icon: 'ph-chat-circle-text', text: `ผู้ขายตอบคำถามของคุณใน "${link(q).title}" แล้ว` });
  return out;
}

/* ปุ่ม "ถามผู้ขาย" ด้านบน เลื่อนลงมาที่ช่องถาม-ตอบ */
document.addEventListener('click', e => {
  if (!e.target.closest('.qa-jump') || !view) return;
  view.el.scrollIntoView({ block: 'start' });
  const ta = view.el.querySelector('#qa-q');
  if (ta) ta.focus({ preventScroll: true });
});

window.ldQA = { mount, loadNotes, jump: id => { jumpTo = id; } };
})();
