/* แท็บกระทู้: ห้องด้วงกว่าง / ห้องด้วงคีม / ห้องด้วงดอกไม้
   กติกาทั้งหมดบังคับที่ฐานข้อมูล (sql/forum.sql) หน้านี้แค่แสดงผลและเรียกฟังก์ชัน
   ประหยัดโควตา Supabase:
   - หน้ารายการดึงแค่คอลัมน์ที่ใช้ (excerpt แทนเนื้อหาเต็ม) ทีละ 20 กระทู้ กด "โหลดเพิ่ม" ถึงจะดึงต่อ
   - จำผลที่โหลดแล้วไว้ในหน้า 2 นาที กดกลับไปกลับมาไม่ดึงซ้ำ
   - ไม่มี realtime ไม่มีตั้งเวลาดึงข้อมูลเอง
   - รูปอัปโหลดไป Cloudflare R2 (ไม่กินโควตา Supabase) หน้ารายการไม่โหลดรูป โหลดเฉพาะตอนเปิดอ่านกระทู้ */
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

const timeAgo = iso => {
  const m = Math.floor(Math.max(0, Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'เมื่อสักครู่';
  if (m < 60) return `${m} นาทีที่แล้ว`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ชม.ที่แล้ว`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} วันที่แล้ว`;
  return new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
};

const ROOMS = {
  rhino:  { name: 'ห้องด้วงกว่าง',   icon: 'ph-shield-chevron', desc: 'เฮอร์คิวลิส แอตลาส คอเคซัส กว่างชน และด้วงมีเขาทุกชนิด' },
  stag:   { name: 'ห้องด้วงคีม',     icon: 'ph-bug-beetle',     desc: 'ด้วงคีมทุกสายพันธุ์ ปาลาวัน ยีราฟ สายรุ้ง ไทรทัน' },
  flower: { name: 'ห้องด้วงดอกไม้',  icon: 'ph-flower',         desc: 'ด้วงดอกไม้และด้วงกินผลไม้ เช่น ทอร์ควาตา ด้วงกุหลาบ' },
};
const KINDS = {
  share:    { name: 'แชร์ประสบการณ์', icon: 'ph-chat-circle-text' },
  tip:      { name: 'เทคนิคการเลี้ยง', icon: 'ph-lightbulb' },
  question: { name: 'ถามปัญหา',       icon: 'ph-question' },
};
const PAGE = 20;
const REPLY_PAGE = 30;
const CACHE_MS = 2 * 60 * 1000;
const MAX_PHOTOS = 4;
const AUTHOR = 'author:profiles!forum_threads_author_id_fkey(id, username, display_name, avatar_url, twb_code)';
const REPLY_AUTHOR = 'author:profiles!forum_replies_author_id_fkey(id, username, display_name, avatar_url, twb_code)';
const LIST_COLS = `id, room, kind, title, excerpt, image_urls, reply_count, last_activity_at, pinned, locked, solved, created_at, ${AUTHOR}`;

/* cache[key] = { items, done, at } — key คือ 'home' หรือ 'room:<ห้อง>:<ประเภท>:<คำค้น>' */
const cache = new Map();
let stats = null, statsAt = 0;
const fresh = at => Date.now() - at < CACHE_MS;
const dropCache = () => { cache.clear(); statsAt = 0; };
const roomFilter = { kind: 'all', q: '' };

/* ---------- ส่วนแสดงผลย่อย ---------- */

function avatarHTML(p, size = 34) {
  const url = p && /^https:\/\//i.test(p.avatar_url || '') ? p.avatar_url : '';
  return `<span class="fr-av" style="width:${size}px;height:${size}px">${url ? `<img src="${esc(url)}" alt="" loading="lazy">` : '<i class="ph-fill ph-user-circle"></i>'}</span>`;
}
function whoHTML(p) {
  if (!p) return '<span class="fr-who">สมาชิก</span>';
  return `<a class="fr-who" href="#profile/${esc(p.id)}">${esc(nameOf(p))}</a>${p.twb_code ? `<span class="fr-twb"><i class="ph-fill ph-seal-check"></i>${esc(p.twb_code)}</span>` : ''}`;
}
function kindBadge(t) {
  const k = KINDS[t.kind] || KINDS.share;
  if (t.kind === 'question' && t.solved) return `<span class="fr-kind fr-kind-solved"><i class="ph-fill ph-check-circle"></i>แก้ได้แล้ว</span>`;
  return `<span class="fr-kind fr-kind-${esc(t.kind)}"><i class="ph ${k.icon}"></i>${k.name}</span>`;
}
/* เนื้อหาที่สมาชิกพิมพ์: กัน HTML ทั้งหมด แล้วทำลิงก์ https ให้กดได้ */
function bodyHTML(s) {
  return esc(s).replace(/https:\/\/[^\s<]+[^\s<.,!?)'"]/g, u => `<a href="${u}" target="_blank" rel="noopener nofollow ugc">${u}</a>`)
    .replace(/\n/g, '<br>');
}

function rowHTML(t, showRoom) {
  const n = (t.image_urls || []).length;
  return `
    <a class="fr-row${t.pinned ? ' fr-pinned' : ''}" href="#forum/${esc(t.id)}">
      ${avatarHTML(t.author, 38)}
      <div class="fr-row-mid">
        <div class="fr-row-tags">
          ${t.pinned ? '<span class="fr-pin"><i class="ph-fill ph-push-pin"></i>ปักหมุด</span>' : ''}
          ${kindBadge(t)}
          ${showRoom && ROOMS[t.room] ? `<span class="fr-roomtag">${ROOMS[t.room].name}</span>` : ''}
          ${t.locked ? '<i class="ph-fill ph-lock-simple fr-lock" title="ล็อกแล้ว"></i>' : ''}
        </div>
        <b class="fr-row-title">${esc(t.title)}</b>
        <p class="fr-row-ex">${esc(t.excerpt)}</p>
        <small class="fr-row-meta"><span>${esc(nameOf(t.author))}</span> · <span>${esc(timeAgo(t.last_activity_at))}</span>${n ? ` · <i class="ph ph-image"></i>${n}` : ''}</small>
      </div>
      <div class="fr-row-count" aria-label="จำนวนคำตอบ"><i class="ph ph-chat-dots"></i>${t.reply_count}</div>
    </a>`;
}

const head = (eyebrow, title, newBtn = true, logo = '') => `
  <div class="au-head">
    ${logo ? `<img class="fr-head-logo" src="img/forum/${logo}.webp" alt="" width="72" height="72">` : ''}
    <div><div class="au-eyebrow">${eyebrow}</div><h1 class="au-h1">${title}</h1></div>
    ${newBtn ? '<button type="button" class="btn au-gold" id="fr-new"><i class="ph ph-plus"></i>ตั้งกระทู้</button>' : ''}
  </div>`;

/* ---------- หน้ารวม: 3 ห้อง + กระทู้ล่าสุด ---------- */

async function showHome() {
  const root = $('#forum-root');
  let c = cache.get('home');
  if (!c || !fresh(c.at) || !fresh(statsAt)) {
    if (!c) root.innerHTML = head('Forum', 'กระทู้') + '<div class="skel" style="height:110px"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>';
    try {
      const [st, latest] = await Promise.all([
        sb.rpc('forum_room_stats'),
        sb.from('forum_threads').select(LIST_COLS).order('last_activity_at', { ascending: false }).limit(10),
      ]);
      if (st.error) throw st.error;
      if (latest.error) throw latest.error;
      stats = Object.fromEntries((st.data || []).map(r => [r.room, r]));
      statsAt = Date.now();
      c = { items: latest.data || [], done: true, at: Date.now() };
      cache.set('home', c);
    } catch (err) {
      root.innerHTML = head('Forum', 'กระทู้', false) + `<div class="mb-empty"><p>โหลดกระทู้ไม่สำเร็จ: ${esc(err.message)}</p><p>ถ้าเพิ่งเปิดใช้ แอดมินต้องรัน sql/forum.sql ใน Supabase ก่อน</p></div>`;
      return;
    }
  }
  if (!location.hash.startsWith('#forum') || location.hash.split('/')[1]) return; /* ผู้ใช้กดไปหน้าอื่นระหว่างโหลด */
  root.innerHTML = head('Forum', 'กระทู้') + `
    <p class="fr-intro">แชร์ประสบการณ์ เทคนิคการเลี้ยง หรือถามปัญหา เลือกห้องตามชนิดด้วงได้เลยครับ</p>
    <div class="fr-rooms">
      ${Object.entries(ROOMS).map(([k, r]) => {
        const s = stats[k];
        return `<a class="fr-room" href="#forum/${k}">
          <img class="fr-room-ic" src="img/forum/${k}.webp" alt="" width="72" height="72">
          <span class="fr-room-mid"><b>${r.name}</b><small>${r.desc}</small></span>
          <span class="fr-room-n"><b>${s ? s.threads : 0}</b><small>กระทู้</small></span>
        </a>`;
      }).join('')}
    </div>
    <h2 class="fb-h2"><i class="ph-fill ph-clock-counter-clockwise"></i> เคลื่อนไหวล่าสุด</h2>
    ${c.items.length ? `<div class="fr-list">${c.items.map(t => rowHTML(t, true)).join('')}</div>`
      : `<div class="mb-empty"><i class="ph-fill ph-chats-circle"></i><p>ยังไม่มีกระทู้ เริ่มกระทู้แรกได้เลย</p></div>`}`;
  $('#fr-new').addEventListener('click', () => openCompose(null));
}

/* ---------- หน้าห้อง ---------- */

function roomKey(room) { return `room:${room}:${roomFilter.kind}:${roomFilter.q}`; }

async function fetchRoomPage(room, from) {
  let q = sb.from('forum_threads').select(LIST_COLS).eq('room', room);
  if (roomFilter.kind !== 'all') q = q.eq('kind', roomFilter.kind);
  if (roomFilter.q) q = q.ilike('title', `%${roomFilter.q.replace(/[%_\\]/g, m => '\\' + m)}%`);
  const { data, error } = await q
    .order('pinned', { ascending: false })
    .order('last_activity_at', { ascending: false })
    .range(from, from + PAGE - 1);
  if (error) throw error;
  return data || [];
}

async function showRoom(room) {
  const r = ROOMS[room];
  const root = $('#forum-root');
  const key = roomKey(room);
  let c = cache.get(key);
  if (!c || !fresh(c.at)) {
    root.innerHTML = head('Forum', r.name, true, room) + '<div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>';
    try {
      const items = await fetchRoomPage(room, 0);
      c = { items, done: items.length < PAGE, at: Date.now() };
      cache.set(key, c);
    } catch (err) {
      root.innerHTML = head('Forum', r.name, false, room) + `<div class="mb-empty"><p>โหลดกระทู้ไม่สำเร็จ: ${esc(err.message)}</p></div>`;
      return;
    }
  }
  if (location.hash !== '#forum/' + room) return;
  renderRoom(room, c);
}

function renderRoom(room, c) {
  const r = ROOMS[room];
  const root = $('#forum-root');
  const chips = [['all', 'ทั้งหมด'], ...Object.entries(KINDS).map(([k, v]) => [k, v.name])];
  root.innerHTML = `
    <a class="fr-back" href="#forum"><i class="ph ph-arrow-left"></i>ทุกห้อง</a>
    ${head('Forum', r.name, true, room)}
    <p class="fr-intro">${r.desc}</p>
    <form class="fr-search" id="fr-search" role="search">
      <i class="ph ph-magnifying-glass"></i>
      <input id="fr-q" type="search" maxlength="60" placeholder="ค้นหาหัวข้อกระทู้" value="${esc(roomFilter.q)}">
    </form>
    <div class="au-chips" role="group" aria-label="กรองประเภทกระทู้">
      ${chips.map(([k, l]) => `<button type="button" class="au-chip${roomFilter.kind === k ? ' on' : ''}" data-k="${k}">${l}</button>`).join('')}
    </div>
    ${c.items.length ? `<div class="fr-list" id="fr-list">${c.items.map(t => rowHTML(t, false)).join('')}</div>`
      : `<div class="mb-empty"><i class="ph-fill ${r.icon}"></i><p>${roomFilter.q || roomFilter.kind !== 'all' ? 'ไม่พบกระทู้ที่ตรงกับที่เลือก' : 'ห้องนี้ยังไม่มีกระทู้ เริ่มกระทู้แรกได้เลย'}</p></div>`}
    ${c.done ? '' : '<div class="fr-more-wrap"><button type="button" class="btn ghost" id="fr-more">โหลดกระทู้เพิ่ม</button></div>'}`;
  $('#fr-new').addEventListener('click', () => openCompose(room));
  root.querySelectorAll('.au-chip').forEach(b => b.addEventListener('click', () => { roomFilter.kind = b.dataset.k; showRoom(room); }));
  /* ค้นหาตอนกด Enter เท่านั้น ไม่ยิงทุกตัวอักษรที่พิมพ์ */
  $('#fr-search').addEventListener('submit', e => {
    e.preventDefault();
    roomFilter.q = $('#fr-q').value.trim();
    showRoom(room);
  });
  const more = $('#fr-more');
  if (more) more.addEventListener('click', async () => {
    more.disabled = true; more.textContent = 'กำลังโหลด...';
    try {
      const items = await fetchRoomPage(room, c.items.length);
      const seen = new Set(c.items.map(t => t.id));
      c.items.push(...items.filter(t => !seen.has(t.id)));
      c.done = items.length < PAGE;
      renderRoom(room, c);
    } catch (err) {
      toast(err.message); more.disabled = false; more.textContent = 'โหลดกระทู้เพิ่ม';
    }
  });
}

/* ---------- หน้าอ่านกระทู้ ---------- */

const view = { id: null, thread: null, replies: [], done: true };

async function showThread(id) {
  const root = $('#forum-root');
  if (view.id !== id) {
    root.innerHTML = '<div class="skel" style="height:260px"></div><div class="skel skel-row"></div>';
    const [t, r] = await Promise.all([
      sb.from('forum_threads').select(`*, ${AUTHOR}`).eq('id', id).maybeSingle(),
      sb.from('forum_replies').select(`id, body, image_url, created_at, author_id, ${REPLY_AUTHOR}`)
        .eq('thread_id', id).order('created_at', { ascending: true }).range(0, REPLY_PAGE - 1),
    ]);
    if (t.error || r.error) {
      root.innerHTML = `<div class="mb-empty"><p>โหลดกระทู้ไม่สำเร็จ: ${esc((t.error || r.error).message)}</p></div>`;
      return;
    }
    if (!t.data) {
      root.innerHTML = `<a class="fr-back" href="#forum"><i class="ph ph-arrow-left"></i>ทุกห้อง</a>
        <div class="mb-empty"><i class="ph-fill ph-chats-circle"></i><p>ไม่พบกระทู้นี้ อาจถูกลบไปแล้ว</p></div>`;
      return;
    }
    Object.assign(view, { id, thread: t.data, replies: r.data || [], done: (r.data || []).length < REPLY_PAGE });
  }
  if (location.hash !== '#forum/' + id) return;
  renderThread();
}

function replyHTML(r, i) {
  const p = me();
  const canDel = p && (r.author_id === p.id || isStaff());
  const img = IMG_OK.test(r.image_url || '') ? r.image_url : '';
  return `
    <div class="fr-reply" id="r-${esc(r.id)}">
      ${avatarHTML(r.author, 32)}
      <div class="fr-reply-mid">
        <div class="fr-reply-head">${whoHTML(r.author)}<small>#${i + 1} · <span>${esc(timeAgo(r.created_at))}</span></small>
          ${canDel ? `<button type="button" class="fr-icon-btn fr-del-reply" data-id="${esc(r.id)}" aria-label="ลบข้อความนี้"><i class="ph ph-trash"></i></button>` : ''}</div>
        <div class="fr-text">${bodyHTML(r.body)}</div>
        ${img ? `<button type="button" class="fr-img fr-img-sm" data-lb="r" data-i="${i}" aria-label="ดูรูปประกอบคำตอบ"><img src="${esc(img)}" alt="รูปประกอบคำตอบ" loading="lazy"></button>` : ''}
      </div>
    </div>`;
}

function renderThread() {
  const t = view.thread;
  const p = me();
  const mine = p && t.author_id === p.id;
  const staff = isStaff();
  const room = ROOMS[t.room] || ROOMS.rhino;
  const imgs = (t.image_urls || []).filter(u => IMG_OK.test(u));
  const canReply = p && (!t.locked || staff);
  const root = $('#forum-root');
  root.innerHTML = `
    <a class="fr-back" href="#forum/${esc(t.room)}"><i class="ph ph-arrow-left"></i>${room.name}</a>
    <article class="fr-thread">
      <div class="fr-row-tags">
        ${t.pinned ? '<span class="fr-pin"><i class="ph-fill ph-push-pin"></i>ปักหมุด</span>' : ''}
        ${kindBadge(t)}
        ${t.locked ? '<span class="fr-kind"><i class="ph-fill ph-lock-simple"></i>ล็อกแล้ว</span>' : ''}
      </div>
      <h1 class="fr-title">${esc(t.title)}</h1>
      <div class="fr-author">${avatarHTML(t.author, 40)}<div>${whoHTML(t.author)}
        <small>${esc(timeAgo(t.created_at))}${t.edited_at ? ' · แก้ไขแล้ว' : ''}</small></div></div>
      <div class="fr-text fr-body">${bodyHTML(t.body)}</div>
      ${imgs.length ? `<div class="fr-imgs">${imgs.map((u, i) => `<button type="button" class="fr-img" data-lb="t" data-i="${i}" aria-label="ดูรูปที่ ${i + 1}"><img src="${esc(u)}" alt="รูปที่ ${i + 1}" loading="lazy"></button>`).join('')}</div>` : ''}
      <div class="fr-actions">
        <button type="button" class="btn ghost" id="fr-share"><i class="ph ph-share-network"></i>แชร์</button>
        ${t.kind === 'question' && (mine || staff) ? `<button type="button" class="btn ghost" id="fr-solved"><i class="ph ph-check-circle"></i>${t.solved ? 'ยังไม่ได้แก้' : 'แก้ปัญหาได้แล้ว'}</button>` : ''}
        ${mine ? '<button type="button" class="btn ghost" id="fr-edit"><i class="ph ph-pencil-simple"></i>แก้ไข</button>' : ''}
        ${staff ? `<button type="button" class="btn ghost" id="fr-pin"><i class="ph ph-push-pin"></i>${t.pinned ? 'เลิกปักหมุด' : 'ปักหมุด'}</button>
          <button type="button" class="btn ghost" id="fr-lock"><i class="ph ph-lock-simple"></i>${t.locked ? 'ปลดล็อก' : 'ล็อกกระทู้'}</button>` : ''}
        ${mine || staff ? '<button type="button" class="btn danger" id="fr-del"><i class="ph ph-trash"></i>ลบ</button>' : ''}
      </div>
    </article>
    <h2 class="fb-h2"><i class="ph-fill ph-chat-dots"></i> ${t.reply_count} คำตอบ</h2>
    <div class="fr-replies">${view.replies.map(replyHTML).join('') || '<p class="pf-none">ยังไม่มีคำตอบ</p>'}</div>
    ${view.done ? '' : '<div class="fr-more-wrap"><button type="button" class="btn ghost" id="fr-more-r">ดูคำตอบเพิ่ม</button></div>'}
    ${canReply ? `
      <form class="fr-reply-form" id="fr-reply-form">
        <textarea id="fr-reply-body" rows="3" maxlength="3000" required placeholder="${t.kind === 'question' ? 'ช่วยตอบหรือแนะนำ...' : 'แสดงความคิดเห็น...'}"></textarea>
        <input type="file" id="fr-reply-file" accept="image/*" hidden>
        <div class="fr-reply-photo" id="fr-reply-photo"></div>
        <div class="fr-reply-foot">
          <label class="btn ghost" for="fr-reply-file"><i class="ph ph-camera"></i>แนบรูป</label>
          <button type="submit" class="btn primary" id="fr-reply-send">ส่งคำตอบ</button>
        </div>
      </form>`
    : t.locked ? '<p class="pf-none">กระทู้นี้ถูกล็อก ตอบเพิ่มไม่ได้</p>'
    : '<div class="mb-empty"><p>เข้าสู่ระบบเพื่อร่วมตอบกระทู้</p><button type="button" class="btn primary" id="fr-login">เข้าสู่ระบบด้วย Gmail</button></div>'}`;
  bindThread();
}

async function act(fn, args, okMsg) {
  const { error } = await sb.rpc(fn, args);
  if (error) { toast(error.message); return false; }
  if (okMsg) toast(okMsg);
  return true;
}

async function reloadThread() {
  const id = view.id;
  view.id = null;
  dropCache();
  await showThread(id);
}

function bindThread() {
  const t = view.thread;
  const on = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
  on('#fr-login', () => window.openAuthModal('login'));
  /* กดรูป: เปิด popup ดูรูป (รูปในกระทู้เลื่อนดูต่อกันได้) */
  const threadImgs = (t.image_urls || []).filter(u => IMG_OK.test(u));
  document.querySelectorAll('#forum-root .fr-img[data-lb]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.lb === 't') openLightbox(threadImgs, +b.dataset.i);
    else { const r = view.replies[+b.dataset.i]; if (r && IMG_OK.test(r.image_url || '')) openLightbox([r.image_url], 0); }
  }));
  on('#fr-share', async () => {
    const url = `${location.origin}${location.pathname}#forum/${t.id}`;
    try {
      if (navigator.share) await navigator.share({ title: t.title, url });
      else { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว'); }
    } catch {}
  });
  on('#fr-solved', async () => { if (await act('forum_set_solved', { p_id: t.id, p_solved: !t.solved })) reloadThread(); });
  on('#fr-pin', async () => { if (await act('forum_moderate', { p_id: t.id, p_pinned: !t.pinned, p_locked: null })) reloadThread(); });
  on('#fr-lock', async () => { if (await act('forum_moderate', { p_id: t.id, p_pinned: null, p_locked: !t.locked })) reloadThread(); });
  on('#fr-edit', () => openCompose(t.room, t));
  on('#fr-del', () => confirmBox('ลบกระทู้นี้?', 'คำตอบทั้งหมดในกระทู้จะถูกลบไปด้วย', async () => {
    if (await act('forum_delete_thread', { p_id: t.id }, 'ลบกระทู้แล้ว')) { dropCache(); view.id = null; window.go('forum/' + t.room); }
  }));
  document.querySelectorAll('.fr-del-reply').forEach(b => b.addEventListener('click', () => confirmBox('ลบข้อความนี้?', '', async () => {
    if (await act('forum_delete_reply', { p_id: b.dataset.id }, 'ลบแล้ว')) reloadThread();
  })));
  on('#fr-more-r', async () => {
    const btn = $('#fr-more-r'); btn.disabled = true;
    const { data, error } = await sb.from('forum_replies').select(`id, body, image_url, created_at, author_id, ${REPLY_AUTHOR}`)
      .eq('thread_id', t.id).order('created_at', { ascending: true }).range(view.replies.length, view.replies.length + REPLY_PAGE - 1);
    if (error) { toast(error.message); btn.disabled = false; return; }
    const seen = new Set(view.replies.map(r => r.id));
    view.replies.push(...(data || []).filter(r => !seen.has(r.id)));
    view.done = (data || []).length < REPLY_PAGE;
    const y = window.scrollY; renderThread(); window.scrollTo(0, y);
  });

  const form = $('#fr-reply-form');
  if (!form) return;
  let photo = null;
  const drawPhoto = () => {
    $('#fr-reply-photo').innerHTML = photo ? `<div class="au-photo"><img src="${photo.url}" alt="รูปที่แนบ">
      <button type="button" class="au-photo-x" id="fr-reply-x" aria-label="เอารูปออก">&times;</button></div>` : '';
    on('#fr-reply-x', () => { URL.revokeObjectURL(photo.url); photo = null; drawPhoto(); });
  };
  $('#fr-reply-file').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const file = await window.ldPrepareImage(f); if (photo) URL.revokeObjectURL(photo.url); photo = { file, url: URL.createObjectURL(file) }; drawPhoto(); }
    catch (err) { toast(err.message || 'เปิดรูปนี้ไม่ได้'); }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#fr-reply-send'); btn.disabled = true;
    try {
      let imageUrl = null;
      if (photo) {
        btn.textContent = 'กำลังอัปโหลดรูป...';
        imageUrl = await uploadForumImage(photo.file, 'reply');
      }
      btn.textContent = 'กำลังส่ง...';
      const { error } = await sb.rpc('forum_reply', { p_thread: t.id, p_body: $('#fr-reply-body').value, p_image_url: imageUrl });
      if (error) throw error;
      toast('ส่งคำตอบแล้ว');
      /* ดึงเฉพาะคำตอบหน้าสุดท้ายใหม่ ไม่ต้องโหลดทั้งกระทู้ */
      t.reply_count += 1;
      if (view.done) {
        const { data } = await sb.from('forum_replies').select(`id, body, image_url, created_at, author_id, ${REPLY_AUTHOR}`)
          .eq('thread_id', t.id).order('created_at', { ascending: true }).range(view.replies.length, view.replies.length + REPLY_PAGE - 1);
        view.replies.push(...(data || []));
      }
      dropCache();
      renderThread();
      const last = document.querySelector('.fr-reply:last-child');
      if (last) last.scrollIntoView({ block: 'center' });
    } catch (err) {
      toast(err.message || 'ส่งไม่สำเร็จ');
      btn.disabled = false; btn.textContent = 'ส่งคำตอบ';
    }
  });
}

/* ---------- popup ดูรูป: ปัดซ้าย/ขวา ลูกศร ปุ่มปิด กดพื้นหลังหรือ Esc เพื่อปิด ---------- */

let lbClose = null;
window.ldLightbox = (urls, start) => openLightbox(urls, start); /* หน้าแจ้งโกงใช้ร่วม */
function openLightbox(urls, start) {
  if (!urls.length) return;
  if (lbClose) lbClose();
  let i = Math.max(0, Math.min(start, urls.length - 1));
  const many = urls.length > 1;
  const box = document.createElement('div');
  box.className = 'fr-lb';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'ดูรูป');
  box.innerHTML = `
    <button type="button" class="fr-lb-x" aria-label="ปิด"><i class="ph ph-x"></i></button>
    ${many ? '<span class="fr-lb-n"></span>' : ''}
    <img class="fr-lb-img" alt="">
    ${many ? `<button type="button" class="fr-lb-nav prev" aria-label="รูปก่อนหน้า"><i class="ph ph-caret-left"></i></button>
      <button type="button" class="fr-lb-nav next" aria-label="รูปถัดไป"><i class="ph ph-caret-right"></i></button>` : ''}`;
  document.body.appendChild(box);
  const img = box.querySelector('.fr-lb-img');
  const show = k => {
    i = (k + urls.length) % urls.length;
    img.src = urls[i];
    img.alt = `รูปที่ ${i + 1}`;
    const n = box.querySelector('.fr-lb-n'); if (n) n.textContent = `${i + 1}/${urls.length}`;
  };
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const onKey = e => {
    if (e.key === 'Escape') close();
    else if (many && e.key === 'ArrowLeft') show(i - 1);
    else if (many && e.key === 'ArrowRight') show(i + 1);
  };
  const close = () => {
    box.remove();
    document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    lbClose = null;
  };
  lbClose = close;
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);
  box.querySelector('.fr-lb-x').addEventListener('click', close);
  box.addEventListener('click', e => { if (e.target === box) close(); });
  if (many) {
    box.querySelector('.fr-lb-nav.prev').addEventListener('click', () => show(i - 1));
    box.querySelector('.fr-lb-nav.next').addEventListener('click', () => show(i + 1));
    let x0 = null, y0 = null;
    box.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    box.addEventListener('touchend', e => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) show(i + (dx < 0 ? 1 : -1));
    });
  }
  show(i);
  box.querySelector('.fr-lb-x').focus();
}

/* ---------- อัปโหลดรูป -> R2 ---------- */

async function uploadForumImage(file, name) {
  const blob = await window.resizeImage(file, 1280, 0.76, 'image/webp');
  const url = await window.uploadR2(blob, name, 'forum').catch(() => null);
  if (!url) throw new Error('อัปโหลดรูปไม่สำเร็จ (วันนี้อาจอัปโหลดครบจำนวนแล้ว) ลองใหม่ หรือส่งโดยไม่แนบรูป');
  return url;
}

/* ---------- ตั้งกระทู้ / แก้ไข ---------- */

function closeModal() { $('#modal-slot').innerHTML = ''; }

function confirmBox(title, sub, onYes) {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="fr-ov"><div class="modal">
    <h3>${esc(title)}</h3>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
    <div class="modal-actions"><button type="button" class="btn ghost" id="fr-no">ยกเลิก</button><button type="button" class="btn danger" id="fr-yes">ลบ</button></div>
  </div></div>`;
  $('#fr-no').addEventListener('click', closeModal);
  $('#fr-ov').addEventListener('click', e => { if (e.target.id === 'fr-ov') closeModal(); });
  $('#fr-yes').addEventListener('click', async () => { $('#fr-yes').disabled = true; closeModal(); await onYes(); });
}

function openCompose(room, editing = null) {
  const p = me();
  if (!p) { window.openAuthModal('login'); return; }
  let files = [];
  const cur = editing || { room: room || 'rhino', kind: 'share', title: '', body: '' };
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="fr-ov"><div class="modal" style="max-width:520px">
    <button type="button" class="close" id="fr-x">&times;</button>
    <h3>${editing ? 'แก้ไขกระทู้' : 'ตั้งกระทู้ใหม่'}</h3>
    <p class="sub">สุภาพกับเพื่อนสมาชิก ห้ามโพสต์ขายในกระทู้ (ใช้แท็บประมูลแทน)</p>
    <form id="fr-form">
      <div class="au-2col">
        <div><label for="fr-room">ห้อง</label>
          <select id="fr-room"${editing ? ' disabled' : ''}>${Object.entries(ROOMS).map(([k, r]) => `<option value="${k}"${cur.room === k ? ' selected' : ''}>${r.name}</option>`).join('')}</select></div>
        <div><label for="fr-kind">ประเภท</label>
          <select id="fr-kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}"${cur.kind === k ? ' selected' : ''}>${v.name}</option>`).join('')}</select></div>
      </div>
      <label for="fr-title">หัวข้อ *</label>
      <input id="fr-title" required minlength="5" maxlength="120" value="${esc(cur.title)}" placeholder="เช่น หนอน L3 เฮอร์คิวลิส ตัวเหลือง ควรทำยังไง">
      <label for="fr-body">รายละเอียด *</label>
      <textarea id="fr-body" required minlength="10" maxlength="5000" rows="8" placeholder="เล่าให้ละเอียด เช่น อุณหภูมิ ความชื้น ดินที่ใช้ อายุหนอน">${esc(cur.body)}</textarea>
      <div class="fr-count"><span id="fr-n">${cur.body.length}</span>/5000</div>
      ${editing ? '' : `
        <input type="file" id="fr-file" accept="image/*" multiple hidden>
        <div class="au-photos" id="fr-photos"></div>
        <p class="au-fine" style="margin:4px 0 0">แนบรูปได้สูงสุด ${MAX_PHOTOS} รูป ระบบย่อรูปให้อัตโนมัติ</p>`}
      <div class="err" id="fr-err"></div>
      <div class="modal-actions"><button type="submit" class="btn primary" id="fr-submit" style="flex:1">${editing ? 'บันทึก' : 'ตั้งกระทู้'}</button></div>
    </form>
  </div></div>`;
  $('#fr-x').addEventListener('click', closeModal);
  $('#fr-ov').addEventListener('click', e => { if (e.target.id === 'fr-ov') closeModal(); });
  const body = $('#fr-body');
  body.addEventListener('input', () => { $('#fr-n').textContent = body.value.length; });

  const drawPhotos = () => {
    const box = $('#fr-photos');
    if (!box) return;
    box.innerHTML = files.map((f, i) => `
      <div class="au-photo"><img src="${f.url}" alt="รูปที่ ${i + 1}">
        <button type="button" class="au-photo-x" data-i="${i}" aria-label="ลบรูปที่ ${i + 1}">&times;</button></div>`).join('')
      + (files.length < MAX_PHOTOS ? `<label class="au-photo au-photo-add" for="fr-file"><i class="ph ph-camera"></i><span>เพิ่มรูป</span></label>` : '');
    box.querySelectorAll('.au-photo-x').forEach(b => b.addEventListener('click', () => {
      URL.revokeObjectURL(files[+b.dataset.i].url);
      files.splice(+b.dataset.i, 1); drawPhotos();
    }));
  };
  drawPhotos();
  const fileIn = $('#fr-file');
  if (fileIn) fileIn.addEventListener('change', async () => {
    const picked = [...fileIn.files].filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
    fileIn.value = '';
    const room = MAX_PHOTOS - files.length;
    if (picked.length > room) toast(`แนบได้สูงสุด ${MAX_PHOTOS} รูป เลือกไว้ ${room} รูปแรก`);
    const btn = $('#fr-submit'); btn.disabled = true;
    try {
      for (const f of picked.slice(0, room)) {
        try { const file = await window.ldPrepareImage(f); files.push({ file, url: URL.createObjectURL(file) }); drawPhotos(); }
        catch (err) { toast(err.message || 'แปลงรูปไม่สำเร็จ'); }
      }
    } finally { btn.disabled = false; }
  });

  $('#fr-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#fr-submit'); const errEl = $('#fr-err');
    errEl.textContent = ''; btn.disabled = true;
    try {
      if (editing) {
        const { error } = await sb.rpc('forum_edit_thread', {
          p_id: editing.id, p_kind: $('#fr-kind').value, p_title: $('#fr-title').value, p_body: body.value,
        });
        if (error) throw error;
        closeModal(); toast('บันทึกแล้ว');
        reloadThread();
        return;
      }
      let urls = [];
      if (files.length) {
        btn.textContent = 'กำลังอัปโหลดรูป...';
        urls = await Promise.all(files.map((f, i) => uploadForumImage(f.file, i + 1)));
      }
      btn.textContent = 'กำลังโพสต์...';
      const { data: id, error } = await sb.rpc('forum_create_thread', {
        p_room: $('#fr-room').value, p_kind: $('#fr-kind').value,
        p_title: $('#fr-title').value, p_body: body.value, p_image_urls: urls,
      });
      if (error) throw error;
      files.forEach(f => URL.revokeObjectURL(f.url));
      closeModal(); toast('ตั้งกระทู้แล้ว');
      dropCache();
      window.go('forum/' + id);
    } catch (err) {
      errEl.textContent = err.message || 'ไม่สำเร็จ';
      btn.disabled = false; btn.textContent = editing ? 'บันทึก' : 'ตั้งกระทู้';
    }
  });
}

/* ---------- เส้นทาง: #forum, #forum/<ห้อง>, #forum/<id กระทู้> ---------- */

let lastRoom = null;
function route(arg) {
  if (arg && UUID.test(arg)) return showThread(arg);
  if (arg && ROOMS[arg]) {
    if (lastRoom !== arg) { roomFilter.kind = 'all'; roomFilter.q = ''; lastRoom = arg; }
    return showRoom(arg);
  }
  return showHome();
}
window.addEventListener('tab-shown', e => { if (e.detail.tab === 'forum') route(e.detail.arg); });
/* ล็อกอิน/ออกจากระบบ: วาดหน้าใหม่ให้ปุ่มตอบ/ลบถูกต้อง (ใช้ข้อมูลที่โหลดไว้แล้ว ไม่ดึงซ้ำ) */
window.addEventListener('profile-updated', () => {
  if (!location.hash.startsWith('#forum')) return;
  const arg = location.hash.split('/')[1];
  if (arg && UUID.test(arg) && view.id === arg) renderThread(); else route(arg);
});
})();
