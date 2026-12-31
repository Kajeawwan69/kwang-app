/* LIANGDUANG Community — โปรไฟล์ + ประมูล + รหัสซื้อขาย TWB */
(() => {
'use strict';

const sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
window.sb = sb;

const RANK_SPECIES = [
  ['Dynastes hercules', 'เฮอร์คิวลิส'],
  ['Dynastes neptunus', 'เนปจูน'],
  ['Chalcosoma caucasus', 'คอเคซัส'],
  ['Chalcosoma atlas', 'แอตลาส'],
  ['Xylotrupes gideon', 'กว่างชน'],
  ['Eupatorus gracilicornis', 'กว่างห้าเขา'],
  ['Allomyrina dichotoma', 'คาบูโตะ'],
  ['Dorcus titanus palawanicus', 'ปาลาวัน'],
  ['Prosopocoilus giraffa', 'คีมยีราฟ'],
  ['Phalacrognathus muelleri', 'คีมสายรุ้ง'],
  ['Mecynorrhina torquata', 'ด้วงดอกไม้ยักษ์'],
];
const randomSpecies = () => RANK_SPECIES[Math.floor(Math.random() * RANK_SPECIES.length)];


const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const timeAgo = iso => {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'เมื่อสักครู่';
  if (m < 60) return `${m} นาทีที่แล้ว`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ชม.ที่แล้ว`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} วันที่แล้ว`;
  return new Date(iso).toLocaleDateString(window.LD_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
};

/* มือถือ Samsung/iPhone ถ่ายรูปเป็น .heic ซึ่ง Chrome/Android เปิดไม่ได้ (รูปขึ้นไอคอนเสีย ย่อรูปไม่ได้ ลงโพสต์ไม่สำเร็จ)
   เจอไฟล์ heic เมื่อไหร่ แปลงเป็น jpeg ในเครื่องก่อน โหลดตัวแปลง (heic2any) เฉพาะตอนต้องใช้เท่านั้น */
const isHeic = file => /image\/hei[cf]/i.test(file.type || '') || /\.hei[cf]$/i.test(file.name || '');
let heicLib = null;
function loadHeicLib() {
  if (window.heic2any) return Promise.resolve(window.heic2any);
  heicLib = heicLib || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
    s.onload = () => window.heic2any ? res(window.heic2any) : rej(new Error('โหลดตัวแปลงรูป HEIC ไม่สำเร็จ'));
    s.onerror = () => { heicLib = null; rej(new Error('โหลดตัวแปลงรูป HEIC ไม่สำเร็จ ลองใหม่อีกครั้ง')); };
    document.head.appendChild(s);
  });
  return heicLib;
}
async function prepareImage(file) {
  if (!file || !isHeic(file)) return file;
  /* Safari เปิด heic ได้เองอยู่แล้ว ไม่ต้องแปลง */
  try { (await createImageBitmap(file)).close(); return file; } catch {}
  const heic2any = await loadHeicLib();
  let out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
  if (Array.isArray(out)) out = out[0];
  const name = (file.name || 'photo').replace(/\.hei[cf]$/i, '') + '.jpg';
  try { return new File([out], name, { type: 'image/jpeg' }); } catch { return out; }
}

async function resizeImage(file, maxDim = 1600, quality = 0.82, type = 'image/jpeg') {
  let source, width, height;
  file = await prepareImage(file);
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    width = source.width; height = source.height;
  } catch {
    source = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('เปิดไฟล์รูปนี้ไม่ได้ ลองเลือกรูปอื่น หรือแคปหน้าจอรูปนั้นแล้วใช้รูปที่แคปแทน'));
      img.src = URL.createObjectURL(file);
    });
    width = source.naturalWidth; height = source.naturalHeight;
  }
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW; canvas.height = outH;
  canvas.getContext('2d').drawImage(source, 0, 0, outW, outH);
  let blob = await new Promise(res => canvas.toBlob(res, type, quality));
  /* iPhone / แอป Line / Facebook ทำ webp ไม่ได้ ถอยกลับไปใช้ jpeg
     jpeg ไฟล์ใหญ่กว่า webp ที่คุณภาพเท่ากันมาก จึงลดคุณภาพลงอีกนิดให้ขนาดใกล้เคียงกัน */
  if (blob && blob.type !== type) blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', Math.max(0.6, quality - 0.12)));
  return blob || file;
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} หมดเวลา — เน็ตอาจช้าหรือหลุด ลองรีเฟรชใหม่`)), ms)),
  ]);
}

function toast(msg) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

const state = {
  user: null,
  profile: null,
  posts: [],
  likeCounts: new Map(),   // postId -> number
  myLikes: new Set(),      // postIds liked by current user
  comments: new Map(),     // postId -> array of {body, created_at, profiles}
  composerFile: null,
  authMode: 'login',       // 'login' | 'signup'
};

/* ให้ my-beetles.js (คนละไฟล์/คนละ closure) อ่านโปรไฟล์ปัจจุบันได้ */
window.getCurrentProfile = () => state.profile;
/* ให้ไฟล์อื่น (เช่น seller-credit.js) เปิด modal login ตัวเดียวกันได้ */
window.openAuthModal = mode => openAuthModal(mode);
window.openProfileModal = () => openProfileModal();
window.ldLogout = () => handleLogout();
window.ldOpenAdmin = () => openAdminModal();
/* แอดมินเปิดโปรไฟล์นี้มาจากแผงควบคุมหรือไม่ (auctions.js ใช้ทำปุ่มกลับไปแผงควบคุม) */
window.ldFromAdmin = id => adminView.from === id;
/* ลิงก์แชร์แบบสั้น เช่น /a/843923b9a3 ให้ Line / Facebook โชว์รูปและราคาของรายการ (functions/_lib/share.js) */
window.shareUrl = (kind, id) => `${location.origin}/${kind}/${String(id).replace(/-/g, '').slice(0, 10)}`;
window.resizeImage = (f, d, q, t) => resizeImage(f, d, q, t);
window.ldPrepareImage = f => prepareImage(f);
window.ldToast = msg => {
  toast(msg);
  /* ข้อความจาก block_suspended() ในฐานข้อมูล: เพิ่งถูกระงับระหว่างใช้งาน ขึ้นหน้าระงับเลย */
  if (String(msg).startsWith('บัญชีของคุณถูกระงับ') && window.ldCheckLock) window.ldCheckLock(true).catch(() => {});
};
window.refreshSession = () => refreshSession();

/* ---------- auth ---------- */

async function ensureProfile(user) {
  const { data: existing } = await sb.from('profiles').select('id').eq('id', user.id).maybeSingle();
  if (existing) return;
  const meta = user.user_metadata || {};
  const base = (meta.username || meta.full_name || meta.name || (user.email || 'user').split('@')[0])
    .toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'user';
  const [species, speciesTh] = randomSpecies();
  let username = base;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { error } = await sb.from('profiles').insert({
      id: user.id, username, display_name: meta.username || meta.full_name || meta.name || username,
      avatar_url: meta.avatar_url || meta.picture || null,
      page_name: meta.page_name || null, line_id: meta.line_id || null, facebook_url: normUrl(meta.facebook_url) || null,
      rank_species: species, rank_species_th: speciesTh,
    });
    if (!error) return;
    if (!String(error.message).includes('duplicate')) throw error;
    username = base + Math.floor(Math.random() * 10000);
  }
}

let refreshing = null;
let booted = false; /* init() เริ่มแล้ว: การโหลดผู้ใช้ครั้งแรกเป็นหน้าที่ของ init() ที่เดียว */
function refreshSession() {
  const run = loadSession().finally(() => { if (refreshing === run) refreshing = null; });
  refreshing = run;
  return run;
}
async function loadSession() {
  const { data: { session } } = await sb.auth.getSession();
  state.user = session ? session.user : null;
  if (state.user) {
    let { data } = await sb.from('profile_ranks').select('*').eq('id', state.user.id).maybeSingle();
    if (!data) {
      await ensureProfile(state.user);
      ({ data } = await sb.from('profile_ranks').select('*').eq('id', state.user.id).maybeSingle());
    }
    state.profile = data || null;
  } else {
    state.profile = null;
  }
  if (window.ldCheckLock) await window.ldCheckLock().catch(() => {});
  renderAuthSlot();
  if (document.body.classList.contains('sp-locked')) return;
  if (state.profile && !state.profile.page_name) openCompleteProfileModal();
}

/* เลื่อนไปทำหลัง callback จบ: เรียก sb.auth ข้างใน callback ตรงๆ จะค้าง (ข้อจำกัดของ supabase-js) */
/* supabase-js ส่ง SIGNED_IN / TOKEN_REFRESHED ทุกครั้งที่สลับแท็บกลับมา: ข้ามถ้ายังเป็นคนเดิม ไม่งั้นหน้าจะรีเฟรชเอง */
sb.auth.onAuthStateChange((event, session) => {
  const sameUser = () => (session && session.user ? session.user.id : null) === (state.user ? state.user.id : null);
  if (sameUser() && event !== 'USER_UPDATED') return;
  setTimeout(async () => {
    if (!booted) return;
    /* กำลังโหลดผู้ใช้อยู่แล้ว รอผลนั้นแทนการโหลดซ้ำ */
    if (refreshing) await refreshing.catch(() => {});
    if (!sameUser() || event === 'USER_UPDATED') refreshSession();
  }, 0);
});

/* ฐานข้อมูลรับเฉพาะลิงก์ https:// (กันลิงก์ javascript: ที่ใช้หลอกคนกด) */
const normUrl = u => {
  u = String(u || '').trim();
  if (!u) return '';
  if (/^http:\/\//i.test(u)) return 'https://' + u.slice(7);
  return /^https:\/\//i.test(u) ? u : 'https://' + u.replace(/^\/+/, '');
};

/* ต้องตรงกับ public.is_facebook_url ใน sql/require_facebook_link.sql */
const FB_URL = /^https:\/\/((www|m|web|mbasic|touch|[a-z]{2}-[a-z]{2})\.)?(facebook\.com|fb\.com|fb\.me)\/(?!(home\.php|login(\.php)?|marketplace|watch|profile\.php(?!\?(.*&)?id=[0-9]))([\/?#]|$))[a-z0-9%]/i;
window.isFacebookUrl = u => FB_URL.test(String(u || '').trim());
const FB_LINK_ERR = 'ใส่ลิงก์เพจหรือโปรไฟล์ Facebook ของคุณ เช่น https://facebook.com/ชื่อเพจ';

async function handleCompleteProfile(userId, pageName, lineId, facebookUrl, extra = {}) {
  facebookUrl = normUrl(facebookUrl);
  if (facebookUrl && !window.isFacebookUrl(facebookUrl)) throw new Error(FB_LINK_ERR);
  const update = { page_name: pageName, line_id: lineId || null, facebook_url: facebookUrl || null, ...extra };
  if (!state.profile.rank_species) {
    const [species, speciesTh] = randomSpecies();
    update.rank_species = species;
    update.rank_species_th = speciesTh;
  }
  const { error } = await sb.from('profiles').update(update).eq('id', userId);
  if (error) throw error;
}

async function handleGoogleLogin() {
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw error;
}

async function handleLogout() {
  await sb.auth.signOut();
  toast('ออกจากระบบแล้ว');
}

/* ---------- auth UI ---------- */

function renderAuthSlot() {
  const slot = $('#auth-slot');
  if (state.user && state.profile) {
    const avatar = state.profile.avatar_url
      ? `<img src="${esc(state.profile.avatar_url)}" alt="">`
      : `<i class="ph-fill ph-user-circle"></i>`;
    slot.innerHTML = `
      <button type="button" class="user-chip" id="open-profile-btn">${avatar}${esc(state.profile.display_name || state.profile.username)}</button>`;
    $('#open-profile-btn').addEventListener('click', () => window.go('profile'));
  } else {
    slot.innerHTML = `<button type="button" class="btn primary" id="login-btn">เข้าสู่ระบบ</button>`;
    $('#login-btn').addEventListener('click', () => openAuthModal('login'));
  }
  /* วาดหน้าใหม่เฉพาะเมื่อข้อมูลผู้ใช้เปลี่ยนจริง */
  const sig = JSON.stringify([state.user && state.user.id, state.profile]);
  if (sig === lastProfileSig) return;
  lastProfileSig = sig;
  window.dispatchEvent(new Event('profile-updated'));
}
let lastProfileSig = null;

function openAuthModal(mode) {
  state.authMode = mode;
  renderModal();
}
function closeModal() { $('#modal-slot').innerHTML = ''; }

/* อัปโหลดรูปไป Cloudflare R2 ผ่าน /api/upload (functions/api/upload.js) คืนลิงก์ img.liangduang.com หรือ null
   kind: 'auction' (ค่าเริ่มต้น ต้องมีรหัส TWB), 'avatar' (รูปโปรไฟล์) หรือ 'forum' (รูปในกระทู้) */
const R2_BASE = 'https://img.liangduang.com/';
async function uploadR2(blob, name, kind = 'auction') {
  const { data } = await sb.auth.getSession();
  const token = data && data.session && data.session.access_token;
  if (!token) return null;
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': blob.type || 'image/jpeg', 'X-Name': String(name), 'X-Kind': kind },
    body: blob,
  });
  if (!res.ok) return null;
  const out = await res.json().catch(() => null);
  return out && typeof out.url === 'string' && out.url.startsWith(R2_BASE) ? out.url : null;
}
window.uploadR2 = uploadR2;

async function handleAvatarUpload(file) {
  const resized = await resizeImage(file, 400, 0.85);
  /* เก็บที่ Cloudflare R2 ก่อน (โหลดรูปฟรีไม่จำกัด ไม่กินโควตา Supabase) ถ้า R2 มีปัญหาค่อยใช้ Supabase Storage แทน */
  let url = await uploadR2(resized, 'avatar', 'avatar').catch(() => null);
  if (!url) {
    const path = `${state.user.id}/avatar.jpg`;
    const { error: upErr } = await sb.storage.from('avatars').upload(path, resized, {
      contentType: 'image/jpeg', cacheControl: '3600', upsert: true,
    });
    if (upErr) throw upErr;
    const { data: pub } = sb.storage.from('avatars').getPublicUrl(path);
    url = `${pub.publicUrl}?t=${Date.now()}`;
  }
  const { error: updErr } = await sb.from('profiles').update({ avatar_url: url }).eq('id', state.user.id);
  if (updErr) throw updErr;
}

function openProfileModal() {
  const p = state.profile;
  const avatarImg = p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : `<i class="ph-fill ph-user-circle"></i>`;
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="profile-overlay">
    <div class="modal">
      <button type="button" class="close" id="profile-close">&times;</button>
      <h3>โปรไฟล์ของฉัน</h3>
      <div class="profile-avatar-row">
        <label class="profile-avatar" id="avatar-preview-wrap">${avatarImg}<span class="edit-badge"><i class="ph-fill ph-camera"></i></span><input type="file" id="avatar-file" accept="image/*" style="display:none"></label>
        <div>
          <div style="font-weight:600">${esc(p.display_name || p.username)}</div>
          <span class="rank-chip">${p.twb_code ? `<i class="ph-fill ph-seal-check"></i>${esc(p.twb_code)}` : 'ยังไม่ผูกรหัส TWB'}</span>
        </div>
      </div>
      <div class="pm-actions">
        ${['admin', 'moderator'].includes(p.role) ? `<button type="button" class="pm-act" id="admin-link"><i class="ph-fill ph-shield-check"></i>แผงควบคุมผู้ดูแล</button>` : ''}
        <button type="button" class="pm-act danger" id="logout-btn"><i class="ph ph-sign-out"></i>ออกจากระบบ</button>
      </div>
      <form id="profile-form">
        <label for="pf-displayname">ชื่อที่แสดง *</label><input id="pf-displayname" required maxlength="40" value="${esc(p.display_name || p.username || '')}">
        <label for="pf-pagename">ชื่อเพจ/ฟาร์ม *</label><input id="pf-pagename" required maxlength="40" value="${esc(p.page_name || '')}">
        <label for="pf-line">Line ID</label><input id="pf-line" maxlength="40" value="${esc(p.line_id || '')}">
        <label for="pf-facebook">ลิงก์ Facebook (ต้องมีถ้าจะบิดประมูล)</label><input id="pf-facebook" type="url" maxlength="200" value="${esc(p.facebook_url || '')}" placeholder="https://facebook.com/...">
        <label for="pf-province">จังหวัด</label><input id="pf-province" maxlength="40" value="${esc(p.province || '')}">
        <label for="pf-bio">แนะนำตัว</label><textarea id="pf-bio" maxlength="300" rows="3" style="width:100%;border:1px solid var(--border);border-radius:10px;padding:10px 12px;font:inherit;font-size:16px;box-sizing:border-box">${esc(p.bio || '')}</textarea>
        <div class="err" id="profile-err"></div>
        <div class="modal-actions"><button type="submit" class="btn primary" id="profile-submit" style="flex:1">บันทึก</button></div>
      </form>
    </div>
  </div>`;
  $('#profile-close').addEventListener('click', closeModal);
  $('#profile-overlay').addEventListener('click', e => { if (e.target.id === 'profile-overlay') closeModal(); });
  if (['admin', 'moderator'].includes(p.role)) $('#admin-link').addEventListener('click', openAdminModal);
  $('#logout-btn').addEventListener('click', () => { closeModal(); handleLogout(); });
  $('#avatar-file').addEventListener('change', async () => {
    const file = $('#avatar-file').files[0];
    if (!file) return;
    const errEl = $('#profile-err');
    errEl.textContent = '';
    try {
      await handleAvatarUpload(file);
      await refreshSession();
      openProfileModal();
    } catch (err) {
      errEl.textContent = 'อัปโหลดรูปไม่สำเร็จ: ' + err.message;
    }
  });
  $('#profile-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#profile-err');
    const submitBtn = $('#profile-submit');
    const pageName = $('#pf-pagename').value.trim();
    const displayName = $('#pf-displayname').value.trim();
    if (!displayName) { errEl.textContent = 'กรอกชื่อที่แสดงก่อนครับ'; return; }
    if (!pageName) { errEl.textContent = 'กรอกชื่อเพจ/ฟาร์มก่อนครับ'; return; }
    submitBtn.disabled = true;
    try {
      await handleCompleteProfile(state.user.id, pageName, $('#pf-line').value.trim(), $('#pf-facebook').value.trim(),
        { display_name: displayName, province: $('#pf-province').value.trim() || null, bio: $('#pf-bio').value.trim() || null });
      closeModal();
      toast('บันทึกโปรไฟล์แล้ว');
      refreshSession();
    } catch (err) {
      errEl.textContent = err.message || 'บันทึกไม่สำเร็จ';
      submitBtn.disabled = false;
    }
  });
}

/* จำตัวกรอง คำค้น และตำแหน่งที่เลื่อนไว้ ให้กลับจากหน้าโปรไฟล์มาดูต่อที่เดิมได้ */
const adminView = { filter: 'all', q: '', from: null, scroll: 0 };

async function openAdminModal() {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="admin-overlay">
    <div class="modal" style="max-width:720px">
      <button type="button" class="close" id="admin-close">&times;</button>
      <h3>แผงควบคุมผู้ดูแล</h3>
      <div id="admin-body"><div class="loading">กำลังโหลด...</div></div>
    </div>
  </div>`;
  $('#admin-close').addEventListener('click', closeModal);
  $('#admin-overlay').addEventListener('click', e => { if (e.target.id === 'admin-overlay') closeModal(); });
  await loadAdminData();
  const box = $('#admin-overlay .modal');
  if (box) box.scrollTop = adminView.scroll;
  adminView.scroll = 0;
}

/* กดชื่อสมาชิกในแผงควบคุม: ปิดแผงแล้วไปหน้าโปรไฟล์ (กด Ctrl/⌘ หรือปุ่มกลางเมาส์ เปิดแท็บใหม่ได้ตามปกติ) */
function openMemberFromAdmin(e) {
  const a = e.target.closest('a[data-member]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  adminView.scroll = $('#admin-overlay .modal').scrollTop;
  adminView.from = a.dataset.member;
  closeModal();
  window.go('profile/' + a.dataset.member);
}

function filterMembers() {
  const q = adminView.q.trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll('#admin-members tr').forEach(tr => {
    const ok = (adminView.filter === 'all' || tr.dataset.st === adminView.filter) && (!q || tr.dataset.q.includes(q));
    tr.hidden = !ok;
    if (ok) shown++;
  });
  $('#admin-none').hidden = shown > 0;
  document.querySelectorAll('.ad-chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === adminView.filter)));
}

async function loadAdminData() {
  const body = $('#admin-body');
  const { data, error } = await sb.from('profile_ranks').select('*').order('created_at', { ascending: false });
  if (error) { body.innerHTML = `<div class="empty">โหลดไม่สำเร็จ: ${esc(error.message)}</div>`; return; }
  /* เบอร์โทรอยู่อีกตาราง ที่เฉพาะแอดมิน/ผู้ดูแลอ่านได้ */
  const { data: reqs } = await sb.from('twb_requests').select('user_id, phone');
  const phones = Object.fromEntries((reqs || []).map(r => [r.user_id, r.phone]));
  renderAdminBody((data || []).map(m => ({ ...m, twb_phone: phones[m.id] || '' })));
}

/* ---------- เช็คคำขอผูกรหัส TWB กับ Google Sheet (ระบบสมัครรหัส) ---------- */
/* หลักที่เชื่อได้: เบอร์โทรในชีตต้องเป็นของรหัสที่ขอ  ชื่อ/เพจใช้เป็นแค่ข้อมูลประกอบ เพราะชีตเก็บชื่อจริงภาษาไทย */
const normCode = c => {
  const m = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^([A-Z]*)0*(\d+)$/);
  return m ? m[1] + m[2] : String(c || '').toUpperCase().trim();
};
/* รูปแบบมาตรฐานของรหัส: เลขอย่างน้อย 3 หลัก ไม่มี 0 นำหน้าเกินนั้น  TWB0123 → TWB123, TWB7 → TWB007, TWB012 คงเดิม */
const canonCode = c => {
  const m = String(c || '').toUpperCase().trim().match(/^([A-Z]+)[-\s]*0*(\d+)$/);
  return m ? m[1] + m[2].padStart(3, '0') : String(c || '').toUpperCase().trim();
};
const normName = s => String(s || '').toLowerCase().replace(/^(นาย|นางสาว|นาง|น\.ส\.)\s*/, '').replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
const nameHint = (mine, sheet) => {
  const a = mine.split('|').map(normName).filter(x => x.length >= 3);
  const b = sheet.map(normName).filter(x => x.length >= 3);
  return a.some(x => b.some(y => x.includes(y) || y.includes(x)));
};
let approvedCache = null;
async function sheetSellers() {
  if (!approvedCache) {
    approvedCache = fetch(`${window.SELLER_API_URL}?page=api&action=approvedSellers`).then(r => r.json())
      .then(j => (j.ok ? j.items || [] : [])).catch(() => []);
  }
  return approvedCache;
}
async function checkOneTwb(el) {
  const code = el.dataset.code, phone = el.dataset.phone, mine = el.dataset.name;
  const want = normCode(code);
  /* รหัสนี้ผูกกับสมาชิกคนอื่นไปแล้ว หรือมีคนอื่นขอรหัสเดียวกันอยู่ ให้เตือนไว้บนสุดเสมอ */
  const alerts = [];
  if (el.dataset.linked) alerts.push(`<div class="twb-taken"><i class="ph-fill ph-warning-octagon"></i><span><b>รหัสนี้ผูกไปแล้ว</b> กับ ${el.dataset.linked}</span></div>`);
  if (+el.dataset.dupes > 0) alerts.push(`<div class="twb-taken"><i class="ph-fill ph-users"></i><span>มีคนขอรหัสนี้พร้อมกัน ${1 + +el.dataset.dupes} คน</span></div>`);
  const set = (cls, html, rank) => {
    el.className = 'twb-check ' + (el.dataset.linked ? 'bad' : cls);
    el.innerHTML = alerts.length ? `<div class="twb-stack">${alerts.join('')}<div class="twb-row">${html}</div></div>` : html;
    el.closest('.admin-req').dataset.rank = el.dataset.linked ? 4 : rank;
  };
  if (!window.SELLER_API_URL) { set('warn', '<i class="ph-fill ph-warning"></i>เช็คกับชีตไม่ได้', 2); return; }
  try {
    /* fetchSheetStatus ค้นเบอร์ทั้งแบบมีขีดและไม่มีขีด (ในชีตบางคนกรอก 062-4526867) */
    const [items, sellers] = await Promise.all([
      phone ? window.fetchSheetStatus(phone) : Promise.resolve([]),
      sheetSellers(),
    ]);
    const hit = items.find(i => normCode(i.memberCode) === want);
    const bySheetCode = sellers.find(s => normCode(s.code) === want);
    const sheetLine = x => `ในชีต: <b>${esc(x.name || '-')}</b>${x.facebook ? ` · FB ${esc(x.facebook)}` : ''}`;
    if (hit && hit.status === 'ลงระบบแล้ว') {
      const similar = nameHint(mine, [hit.name, hit.facebook]);
      set('ok', `<i class="ph-fill ph-check-circle"></i><span><b>รหัสกับเบอร์ตรงกับชีต</b>${similar ? ' · ชื่อคล้ายกัน' : ''}<br>${sheetLine(hit)}</span>`, 0);
    } else if (hit) {
      set('warn', `<i class="ph-fill ph-hourglass-medium"></i><span>เบอร์ตรงกับรหัสนี้ แต่ในชีตสถานะเป็น "${esc(hit.status || '-')}"<br>${sheetLine(hit)}</span>`, 1);
    } else if (items.length) {
      const codes = items.map(i => i.memberCode).filter(Boolean).map(esc).join(', ') || 'ยังไม่มีรหัส';
      set('bad', `<i class="ph-fill ph-x-circle"></i><span><b>ไม่ตรง:</b> เบอร์นี้ในชีตเป็นของ ${codes} (${esc(items[0].name || '-')})</span>`, 3);
    } else if (bySheetCode) {
      const similar = nameHint(mine, [bySheetCode.name, bySheetCode.facebook]);
      set('warn', `<i class="ph-fill ph-question"></i><span><b>ไม่พบเบอร์นี้ในชีต</b> (อาจสมัครด้วยเบอร์อื่น)${similar ? ' · ชื่อคล้ายเจ้าของรหัส' : ''}<br>${sheetLine(bySheetCode)}</span>`, 2);
    } else {
      set('bad', '<i class="ph-fill ph-x-circle"></i><span><b>ไม่พบทั้งรหัสและเบอร์นี้ในชีต</b></span>', 3);
    }
  } catch {
    set('warn', '<i class="ph-fill ph-warning"></i>เช็คกับชีตไม่สำเร็จ ลองเปิดแผงนี้ใหม่', 2);
  }
}
async function checkTwbRequests(body) {
  const els = [...body.querySelectorAll('.twb-check')];
  if (!els.length) return;
  await Promise.all(els.map(checkOneTwb));
  /* เรียงให้อันที่ตรงกันขึ้นก่อน */
  const box = els[0].closest('.admin-req').parentElement;
  [...box.querySelectorAll('.admin-req')].sort((a, b) => (+a.dataset.rank || 0) - (+b.dataset.rank || 0)).forEach(r => box.appendChild(r));
}

function renderAdminBody(members) {
  const body = $('#admin-body');
  const isAdmin = state.profile.role === 'admin';
  const pending = members.filter(m => m.twb_requested);
  const linked = members.filter(m => m.twb_code).length;
  /* ใครถือรหัสไหนอยู่ (เทียบแบบตัด 0 นำหน้า ให้ TWB0123 ชนกับ TWB123) */
  const owners = {};
  members.filter(m => m.twb_code).forEach(m => { (owners[normCode(m.twb_code)] ||= []).push(m); });
  const reqCount = {};
  pending.forEach(m => { const k = normCode(m.twb_requested); reqCount[k] = (reqCount[k] || 0) + 1; });
  const ownerText = m => (owners[normCode(m.twb_requested)] || []).filter(o => o.id !== m.id)
    .map(o => `<b>${esc(o.display_name || o.username)}</b> (${esc(o.twb_code)})`).join(', ');
  const status = m => (m.twb_code ? 'linked' : m.twb_requested ? 'pending' : 'none');
  const count = s => members.filter(m => status(m) === s).length;
  const nameLink = m => `<a class="ad-name" href="#profile/${esc(m.id)}" data-member="${esc(m.id)}" data-no-tr>${esc(m.display_name || m.username || 'สมาชิก')}</a>`;
  const avatar = m => (/^https:\/\//i.test(m.avatar_url || '') ? `<img src="${esc(m.avatar_url)}" alt="" loading="lazy">` : '<i class="ph-fill ph-user"></i>');
  body.innerHTML = `
    <p class="sub">สมาชิกทั้งหมด ${members.length} คน · ผูกรหัส TWB แล้ว ${linked} คน</p>
    ${pending.length ? `
    <div class="sc-intro" style="display:block">
      <b style="display:block;margin-bottom:8px">คำขอผูกรหัส TWB (${pending.length})</b>
      <p style="margin:0 0 10px">เช็คกับรายชื่อใน Google Sheet ว่ารหัสและเบอร์โทรตรงกัน ก่อนกดอนุมัติ</p>
      ${pending.map(m => `
        <div class="admin-req" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 0;border-top:1px dashed var(--border)">
          <span style="flex:1;min-width:180px">${nameLink(m)}
            <span style="color:var(--text-3)"> · ${esc(m.page_name || '-')}</span>
            ${/^https:\/\//i.test(m.facebook_url || '') ? ` · <a href="${esc(m.facebook_url)}" target="_blank" rel="noopener">Facebook</a>` : ''}<br>
            ขอผูก <b>${esc(canonCode(m.twb_requested))}</b>${canonCode(m.twb_requested) !== m.twb_requested ? ` <span style="color:var(--text-3)">(กรอกมาเป็น ${esc(m.twb_requested)})</span>` : ''} · เบอร์ <b>${esc(m.twb_phone || '-')}</b></span>
          <div class="twb-check" data-code="${esc(m.twb_requested)}" data-phone="${esc(m.twb_phone || '')}"
            data-linked="${esc(ownerText(m))}" data-dupes="${reqCount[normCode(m.twb_requested)] - 1}"
            data-name="${esc([m.display_name, m.username, m.page_name].filter(Boolean).join('|'))}"><i class="ph ph-spinner"></i>กำลังเช็คกับชีต...</div>
          <button type="button" class="btn primary twb-approve" data-id="${m.id}" data-code="${esc(canonCode(m.twb_requested))}"
            data-taken="${ownerText(m) ? '1' : ''}">อนุมัติ</button>
          <button type="button" class="btn ghost twb-reject" data-id="${m.id}">ปฏิเสธ</button>
          <a class="btn ghost" href="#profile/${esc(m.id)}" data-member="${esc(m.id)}"><i class="ph ph-user"></i>ดูโปรไฟล์</a>
        </div>`).join('')}
    </div>` : ''}
    <div class="ad-tools">
      <input type="search" id="admin-q" placeholder="ค้นหาชื่อ เพจ หรือรหัส TWB" aria-label="ค้นหาสมาชิก" value="${esc(adminView.q)}">
      <div class="ad-chips">${[['all', 'ทั้งหมด', members.length], ['linked', 'ผูกรหัสแล้ว', linked], ['none', 'ยังไม่ผูกรหัส', count('none')], ['pending', 'รออนุมัติ', count('pending')]]
    .map(([k, l, n]) => `<button type="button" class="ad-chip" data-f="${k}"><span>${l}</span> <b>${n}</b></button>`).join('')}</div>
    </div>
    <table class="rank-table admin-table">
      <thead><tr><th>สมาชิก</th><th>รหัส TWB</th><th>สิทธิ์</th></tr></thead>
      <tbody id="admin-members">
        ${members.map(m => `
          <tr data-st="${status(m)}" data-q="${esc([m.display_name, m.username, m.page_name, m.twb_code, m.twb_requested].filter(Boolean).join(' ').toLowerCase())}">
            <td><div class="ad-who"><span class="sp-av">${avatar(m)}</span>
              <span>${nameLink(m)}${m.page_name ? `<small data-no-tr>${esc(m.page_name)}</small>` : ''}</span></div></td>
            <td>${m.twb_code ? `<span class="ad-st linked"><i class="ph-fill ph-seal-check"></i>${esc(m.twb_code)}</span> <button type="button" class="mb-link twb-unlink" data-id="${m.id}" data-code="${esc(m.twb_code)}">ยกเลิก</button>`
    : m.twb_requested ? `<span class="ad-st pending"><i class="ph-fill ph-hourglass-medium"></i><span>รออนุมัติ</span> ${esc(canonCode(m.twb_requested))}</span>`
      : '<span class="ad-st">ยังไม่ผูกรหัส</span>'}</td>
            <td>
              <select class="role-select" data-id="${m.id}" ${(!isAdmin || m.id === state.user.id) ? 'disabled' : ''}>
                <option value="member" ${m.role === 'member' ? 'selected' : ''}>สมาชิก</option>
                <option value="moderator" ${m.role === 'moderator' ? 'selected' : ''}>ผู้ดูแล</option>
                <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin ระบบ</option>
              </select>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>
    <p class="pf-none" id="admin-none" hidden>ไม่พบสมาชิกที่ตรงกับที่ค้นหา</p>`;
  filterMembers();
  body.onclick = openMemberFromAdmin;
  $('#admin-q').addEventListener('input', e => { adminView.q = e.target.value; filterMembers(); });
  body.querySelectorAll('.ad-chip').forEach(b => b.addEventListener('click', () => { adminView.filter = b.dataset.f; filterMembers(); }));
  checkTwbRequests(body);
  const setCode = async (btn, id, code, msg) => {
    btn.disabled = true;
    const { error } = await sb.rpc('set_twb_code', { target_id: id, code });
    if (error) { btn.disabled = false; toast('ไม่สำเร็จ: ' + error.message); return; }
    toast(msg);
    loadAdminData();
  };
  body.querySelectorAll('.twb-approve').forEach(btn => btn.addEventListener('click', () => {
    if (btn.dataset.taken && !window.confirm(`รหัส ${btn.dataset.code} ผูกกับสมาชิกคนอื่นไปแล้ว ยังจะอนุมัติให้คนนี้อีกคนไหม?`)) return;
    setCode(btn, btn.dataset.id, btn.dataset.code, `ผูกรหัส ${btn.dataset.code} แล้ว`);
  }));
  body.querySelectorAll('.twb-reject').forEach(btn => btn.addEventListener('click', () =>
    setCode(btn, btn.dataset.id, null, 'ปฏิเสธคำขอแล้ว')));
  body.querySelectorAll('.twb-unlink').forEach(btn => btn.addEventListener('click', () => {
    if (!window.confirm(`ยกเลิกการผูกรหัส ${btn.dataset.code}? คนนี้จะโพสต์ขายและลงประมูลใหม่ไม่ได้ และโพสต์ขายเดิมจะถูกซ่อน จนกว่าจะผูกอีกครั้ง`)) return;
    setCode(btn, btn.dataset.id, null, 'ยกเลิกการผูกรหัสแล้ว');
  }));
  body.querySelectorAll('.role-select').forEach(sel => {
    sel.addEventListener('change', async () => {
      const targetId = sel.dataset.id;
      const newRole = sel.value;
      sel.disabled = true;
      const { error } = await sb.rpc('set_user_role', { target_id: targetId, new_role: newRole });
      sel.disabled = false;
      if (error) { toast('เปลี่ยนสิทธิ์ไม่สำเร็จ: ' + error.message); return; }
      toast('เปลี่ยนสิทธิ์แล้ว');
    });
  });
}

function openCompleteProfileModal() {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="complete-profile-overlay">
    <div class="modal">
      <button type="button" class="close" id="complete-profile-close">&times;</button>
      <h3>เติมโปรไฟล์ให้ครบ</h3>
      <p class="sub">บอกชุมชนหน่อยว่าคุณคือใคร</p>
      <form id="complete-profile-form">
        <label for="cp-pagename">ชื่อเพจ/ฟาร์ม *</label><input id="cp-pagename" required maxlength="40">
        <label for="cp-line">Line ID (ไม่บังคับ)</label><input id="cp-line" maxlength="40">
        <label for="cp-facebook">ลิงก์ Facebook (ต้องมีถ้าจะบิดประมูล)</label><input id="cp-facebook" type="url" maxlength="200" placeholder="https://facebook.com/...">
        <div class="err" id="complete-profile-err"></div>
        <div class="modal-actions"><button type="submit" class="btn primary" id="complete-profile-submit" style="flex:1">บันทึก</button></div>
      </form>
    </div>
  </div>`;
  $('#complete-profile-close').addEventListener('click', closeModal);
  $('#complete-profile-overlay').addEventListener('click', e => { if (e.target.id === 'complete-profile-overlay') closeModal(); });
  $('#complete-profile-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#complete-profile-err');
    const submitBtn = $('#complete-profile-submit');
    const pageName = $('#cp-pagename').value.trim();
    if (!pageName) { errEl.textContent = 'กรอกชื่อเพจ/ฟาร์มก่อนครับ'; return; }
    submitBtn.disabled = true;
    try {
      await handleCompleteProfile(state.user.id, pageName, $('#cp-line').value.trim(), $('#cp-facebook').value.trim());
      closeModal();
      toast('บันทึกโปรไฟล์แล้ว');
      refreshSession();
    } catch (err) {
      errEl.textContent = err.message || 'บันทึกไม่สำเร็จ';
      submitBtn.disabled = false;
    }
  });
}

/* เข้าสู่ระบบได้ทาง Google อย่างเดียว (ปิดการสมัครด้วยอีเมล/รหัสผ่านแล้ว) */
function renderModal() {
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="modal-overlay">
    <div class="modal">
      <button type="button" class="close" id="modal-close">&times;</button>
      <h3>เข้าสู่ระบบ / สมัครสมาชิก</h3>
      <p class="sub">ใช้บัญชี Google (Gmail) เพื่อรีวิวผู้ขายและร่วมประมูล</p>
      <button type="button" class="btn primary google-btn" id="google-btn">
        <img src="https://www.google.com/favicon.ico" alt="" width="18" height="18" style="background:#fff;border-radius:50%;padding:2px">เข้าสู่ระบบด้วย Gmail
      </button>
      <div class="err" id="google-err" style="text-align:center"></div>
      <p class="sub" style="text-align:center;margin:8px 0 0;font-size:12.5px">ยังไม่มีบัญชีก็กดปุ่มเดียวกันนี้ ระบบสร้างบัญชีให้อัตโนมัติ ไม่ต้องตั้งรหัสผ่าน</p>
    </div>
  </div>`;
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal-overlay').addEventListener('click', e => { if (e.target.id === 'modal-overlay') closeModal(); });
  $('#google-btn').addEventListener('click', async () => {
    try { await handleGoogleLogin(); }
    catch (err) { $('#google-err').textContent = err.message || 'เข้าสู่ระบบด้วย Gmail ไม่สำเร็จ'; }
  });
}

const TABS = ['auction', 'market', 'forum', 'profile', 'credit', 'feedback', 'suspects'];

function switchTab(tab, arg = null) {
  if (!TABS.includes(tab)) tab = 'auction';
  document.querySelectorAll('.tab').forEach(t => {
    const isActive = t.dataset.tab === tab;
    t.classList.toggle('active', isActive);
    const icon = t.querySelector('i');
    icon.classList.toggle('ph-fill', isActive);
    icon.classList.toggle('ph', !isActive);
  });
  TABS.forEach(name => {
    const pane = $(`#pane-${name}`);
    const show = tab === name;
    pane.style.display = show ? '' : 'none';
    if (show) {
      pane.classList.remove('pane-enter');
      void pane.offsetWidth;
      pane.classList.add('pane-enter');
    }
  });
  window.dispatchEvent(new CustomEvent('tab-shown', { detail: { tab, arg } }));
}

/* จอมือถือเลื่อนใน .world-content ส่วนจอใหญ่เลื่อนทั้งหน้า (ดู CSS ใน community.html) */
const mobileShell = window.matchMedia('(max-width:899px)');
window.ldScroller = () => mobileShell.matches ? $('.world-content') : document.scrollingElement;

/* iOS ดันทั้งหน้าขึ้นตอนเปิดคีย์บอร์ด แล้วบางครั้งไม่ดันกลับ จึงดึงกลับเองหลังพิมพ์เสร็จ */
document.addEventListener('focusout', () => setTimeout(() => {
  const vv = window.visualViewport;
  if (!mobileShell.matches || (vv && vv.scale > 1.01)) return;
  if (document.activeElement && document.activeElement.matches('input,textarea,select,[contenteditable]')) return;
  if (window.scrollY || (vv && vv.offsetTop > 1)) window.scrollTo(0, 0);
}, 150));

/* ลิงก์แบบ #auction/<id>, #profile/<id>, #credit แชร์ลงกลุ่ม Facebook ได้ */
function route() {
  const [tab, arg] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  if (arg !== adminView.from) adminView.from = null;
  switchTab(tab || 'auction', arg || null);
  window.ldScroller().scrollTo(0, 0);
}
window.go = hash => {
  if (location.hash === '#' + hash) route(); else location.hash = hash;
};

/* ---------- boot ---------- */

/* รอให้ทุกสคริปต์ (seller-credit, auctions) โหลดเสร็จก่อน ไม่งั้นคนที่ยังไม่ล็อกอินจะเห็นหน้าว่าง */
async function init() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => window.go(t.dataset.tab)));
  window.addEventListener('hashchange', route);
  booted = true;
  await refreshSession();
  route();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
