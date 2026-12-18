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
  return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
};

async function resizeImage(file, maxDim = 1600, quality = 0.82) {
  let source, width, height;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    width = source.width; height = source.height;
  } catch {
    source = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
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
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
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
window.resizeImage = (f, d, q) => resizeImage(f, d, q);
window.ldToast = msg => toast(msg);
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

async function refreshSession() {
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
  renderAuthSlot();
  if (state.profile && !state.profile.page_name) openCompleteProfileModal();
}

/* เลื่อนไปทำหลัง callback จบ: เรียก sb.auth ข้างใน callback ตรงๆ จะค้าง (ข้อจำกัดของ supabase-js) */
/* supabase-js ส่ง SIGNED_IN / TOKEN_REFRESHED ทุกครั้งที่สลับแท็บกลับมา: ข้ามถ้ายังเป็นคนเดิม ไม่งั้นหน้าจะรีเฟรชเอง */
sb.auth.onAuthStateChange((event, session) => {
  const sameUser = (session && session.user ? session.user.id : null) === (state.user ? state.user.id : null);
  if (sameUser && event !== 'USER_UPDATED') return;
  setTimeout(() => refreshSession(), 0);
});

function authErrorTh(error) {
  const m = String(error && error.message || '');
  if (/Invalid login credentials/i.test(m)) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  if (/Email not confirmed/i.test(m)) return 'ยังไม่ได้ยืนยันอีเมล กดลิงก์ในอีเมลที่เราส่งไปก่อนนะครับ';
  if (/already registered|already exists/i.test(m)) return 'อีเมลนี้สมัครไว้แล้ว ลองเข้าสู่ระบบแทน';
  if (/Password should be/i.test(m)) return 'รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร';
  return m || 'เกิดข้อผิดพลาด';
}

async function handleLogin(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(authErrorTh(error));
}

/* ฐานข้อมูลรับเฉพาะลิงก์ https:// (กันลิงก์ javascript: ที่ใช้หลอกคนกด) */
const normUrl = u => {
  u = String(u || '').trim();
  if (!u) return '';
  if (/^http:\/\//i.test(u)) return 'https://' + u.slice(7);
  return /^https:\/\//i.test(u) ? u : 'https://' + u.replace(/^\/+/, '');
};

async function handleSignup(email, password, username, pageName, lineId, facebookUrl) {
  facebookUrl = normUrl(facebookUrl);
  const { data, error } = await sb.auth.signUp({
    email, password,
    options: {
      emailRedirectTo: location.origin + location.pathname,
      data: { username, page_name: pageName, line_id: lineId || null, facebook_url: facebookUrl || null },
    },
  });
  if (error) throw new Error(authErrorTh(error));
  /* โปรเจกต์เปิด "Confirm email": ยังไม่มี session จนกว่าจะกดลิงก์ในอีเมล
     โปรไฟล์จะถูกสร้างจาก metadata ด้านบนตอนเข้าสู่ระบบครั้งแรก (ensureProfile) */
  if (!data.session) return 'confirm';
  const [species, speciesTh] = randomSpecies();
  const { error: profErr } = await sb.from('profiles').insert({
    id: data.user.id, username, display_name: username,
    page_name: pageName, line_id: lineId || null, facebook_url: facebookUrl || null,
    rank_species: species, rank_species_th: speciesTh,
  });
  if (profErr) throw new Error(profErr.message.includes('duplicate') ? 'ชื่อผู้ใช้นี้มีคนใช้แล้ว' : profErr.message);
}

async function handleCompleteProfile(userId, pageName, lineId, facebookUrl, extra = {}) {
  facebookUrl = normUrl(facebookUrl);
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

async function handleAvatarUpload(file) {
  const resized = await resizeImage(file, 400, 0.85);
  const path = `${state.user.id}/avatar.jpg`;
  const { error: upErr } = await sb.storage.from('avatars').upload(path, resized, {
    contentType: 'image/jpeg', cacheControl: '3600', upsert: true,
  });
  if (upErr) throw upErr;
  const { data: pub } = sb.storage.from('avatars').getPublicUrl(path);
  const bustUrl = `${pub.publicUrl}?t=${Date.now()}`;
  const { error: updErr } = await sb.from('profiles').update({ avatar_url: bustUrl }).eq('id', state.user.id);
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
      ${['admin', 'moderator'].includes(p.role) ? `<button type="button" class="logout-link" id="admin-link" style="color:var(--leaf-deep)"><i class="ph-fill ph-shield-check"></i>แผงควบคุมผู้ดูแล</button>` : ''}
      <button type="button" class="logout-link" id="logout-btn"><i class="ph-fill ph-sign-out"></i>ออกจากระบบ</button>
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
  const set = (cls, html, rank) => { el.className = 'twb-check ' + cls; el.innerHTML = html; el.closest('.admin-req').dataset.rank = rank; };
  if (!window.SELLER_API_URL) { set('warn', '<i class="ph-fill ph-warning"></i>เช็คกับชีตไม่ได้', 2); return; }
  try {
    const [res, sellers] = await Promise.all([
      phone ? fetch(`${window.SELLER_API_URL}?page=api&action=myStatus&phone=${encodeURIComponent(phone)}`).then(r => r.json()) : Promise.resolve({ ok: true, items: [] }),
      sheetSellers(),
    ]);
    const items = (res && res.ok && res.items) || [];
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
  body.innerHTML = `
    <p class="sub">สมาชิกทั้งหมด ${members.length} คน · ผูกรหัส TWB แล้ว ${linked} คน</p>
    ${pending.length ? `
    <div class="sc-intro" style="display:block">
      <b style="display:block;margin-bottom:8px">คำขอผูกรหัส TWB (${pending.length})</b>
      <p style="margin:0 0 10px">เช็คกับรายชื่อใน Google Sheet ว่ารหัสและเบอร์โทรตรงกัน ก่อนกดอนุมัติ</p>
      ${pending.map(m => `
        <div class="admin-req" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 0;border-top:1px dashed var(--border)">
          <span style="flex:1;min-width:180px"><b>${esc(m.display_name || m.username)}</b>
            <span style="color:var(--text-3)"> · ${esc(m.page_name || '-')}</span>
            ${/^https:\/\//i.test(m.facebook_url || '') ? ` · <a href="${esc(m.facebook_url)}" target="_blank" rel="noopener">Facebook</a>` : ''}<br>
            ขอผูก <b>${esc(m.twb_requested)}</b> · เบอร์ <b>${esc(m.twb_phone || '-')}</b></span>
          <div class="twb-check" data-code="${esc(m.twb_requested)}" data-phone="${esc(m.twb_phone || '')}"
            data-name="${esc([m.display_name, m.username, m.page_name].filter(Boolean).join('|'))}"><i class="ph ph-spinner"></i>กำลังเช็คกับชีต...</div>
          <button type="button" class="btn primary twb-approve" data-id="${m.id}" data-code="${esc(m.twb_requested)}">อนุมัติ</button>
          <button type="button" class="btn ghost twb-reject" data-id="${m.id}">ปฏิเสธ</button>
        </div>`).join('')}
    </div>` : ''}
    <table class="rank-table admin-table">
      <thead><tr><th>ชื่อ</th><th>เพจ</th><th>รหัส TWB</th><th>สิทธิ์</th></tr></thead>
      <tbody>
        ${members.map(m => `
          <tr>
            <td><b>${esc(m.display_name || m.username)}</b></td>
            <td style="color:var(--text-3)">${esc(m.page_name || '-')}</td>
            <td>${m.twb_code ? `${esc(m.twb_code)} <button type="button" class="mb-link twb-unlink" data-id="${m.id}" data-code="${esc(m.twb_code)}">ยกเลิก</button>` : '-'}</td>
            <td>
              <select class="role-select" data-id="${m.id}" ${(!isAdmin || m.id === state.user.id) ? 'disabled' : ''}>
                <option value="member" ${m.role === 'member' ? 'selected' : ''}>สมาชิก</option>
                <option value="moderator" ${m.role === 'moderator' ? 'selected' : ''}>ผู้ดูแล</option>
                <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin ระบบ</option>
              </select>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  checkTwbRequests(body);
  const setCode = async (btn, id, code, msg) => {
    btn.disabled = true;
    const { error } = await sb.rpc('set_twb_code', { target_id: id, code });
    if (error) { btn.disabled = false; toast('ไม่สำเร็จ: ' + error.message); return; }
    toast(msg);
    loadAdminData();
  };
  body.querySelectorAll('.twb-approve').forEach(btn => btn.addEventListener('click', () =>
    setCode(btn, btn.dataset.id, btn.dataset.code, `ผูกรหัส ${btn.dataset.code} แล้ว`)));
  body.querySelectorAll('.twb-reject').forEach(btn => btn.addEventListener('click', () =>
    setCode(btn, btn.dataset.id, null, 'ปฏิเสธคำขอแล้ว')));
  body.querySelectorAll('.twb-unlink').forEach(btn => btn.addEventListener('click', () => {
    if (!window.confirm(`ยกเลิกการผูกรหัส ${btn.dataset.code}? คนนี้จะลงประมูลใหม่ไม่ได้จนกว่าจะผูกอีกครั้ง`)) return;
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
        <label for="cp-facebook">ลิงก์ Facebook (ต้องมีถ้าจะบิดประมูล)</label><input id="cp-facebook" type="url" maxlength="200">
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

function renderModal() {
  const isLogin = state.authMode === 'login';
  $('#modal-slot').innerHTML = `
  <div class="modal-overlay" id="modal-overlay">
    <div class="modal">
      <button type="button" class="close" id="modal-close">&times;</button>
      <h3>${isLogin ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}</h3>
      <p class="sub">${isLogin ? 'เข้าสู่ระบบเพื่อรีวิวผู้ขายและร่วมประมูล' : 'สร้างบัญชีเพื่อร่วมชุมชน LIANGDUANG'}</p>
      <button type="button" class="btn primary google-btn" id="google-btn">
        <img src="https://www.google.com/favicon.ico" alt="" width="18" height="18" style="background:#fff;border-radius:50%;padding:2px">${isLogin ? 'เข้าสู่ระบบด้วย Gmail' : 'สมัครด้วย Gmail'}
      </button>
      <div class="err" id="google-err" style="text-align:center"></div>
      <p class="sub" style="text-align:center;margin:8px 0 0;font-size:12.5px">กดครั้งเดียว ไม่ต้องตั้งรหัสผ่าน ใช้บัญชี Google ของคุณได้เลย</p>
      <button type="button" class="divider" id="email-toggle" aria-expanded="false" style="width:100%;background:none;border:none;cursor:pointer;font:inherit"><span>หรือใช้อีเมลอื่น ▾</span></button>
      <form id="auth-form" hidden>
        ${isLogin ? '' : `
        <label for="f-username">ชื่อผู้ใช้ *</label><input id="f-username" required maxlength="24">
        <label for="f-pagename">ชื่อเพจ/ฟาร์ม *</label><input id="f-pagename" required maxlength="40">`}
        <label for="f-email">อีเมล</label><input id="f-email" type="email" required>
        <label for="f-password">รหัสผ่าน</label><input id="f-password" type="password" required minlength="6">
        ${isLogin ? '' : `
        <label for="f-line">Line ID (ไม่บังคับ)</label><input id="f-line" maxlength="40">
        <label for="f-facebook">ลิงก์ Facebook (ต้องมีถ้าจะบิดประมูล)</label><input id="f-facebook" type="url" maxlength="200">`}
        <div class="err" id="auth-err"></div>
        <div class="modal-actions">
          <button type="submit" class="btn primary" id="auth-submit">${isLogin ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}</button>
        </div>
      </form>
      <div class="switch">
        ${isLogin ? 'ยังไม่มีบัญชี?' : 'มีบัญชีอยู่แล้ว?'}
        <button type="button" id="switch-mode">${isLogin ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ'}</button>
      </div>
    </div>
  </div>`;
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal-overlay').addEventListener('click', e => { if (e.target.id === 'modal-overlay') closeModal(); });
  $('#switch-mode').addEventListener('click', () => openAuthModal(isLogin ? 'signup' : 'login'));
  $('#email-toggle').addEventListener('click', () => {
    const form = $('#auth-form');
    form.hidden = !form.hidden;
    $('#email-toggle').setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) form.querySelector('input').focus();
  });
  $('#google-btn').addEventListener('click', async () => {
    try { await handleGoogleLogin(); }
    catch (err) { $('#google-err').textContent = err.message || 'เข้าสู่ระบบด้วย Gmail ไม่สำเร็จ'; }
  });
  $('#auth-form').addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = $('#auth-submit');
    const errEl = $('#auth-err');
    errEl.textContent = '';
    submitBtn.disabled = true;
    const email = $('#f-email').value.trim();
    const password = $('#f-password').value;
    try {
      if (isLogin) {
        await handleLogin(email, password);
      } else {
        const username = $('#f-username').value.trim();
        const pageName = $('#f-pagename').value.trim();
        const lineId = $('#f-line').value.trim();
        const facebookUrl = $('#f-facebook').value.trim();
        const result = await handleSignup(email, password, username, pageName, lineId, facebookUrl);
        if (result === 'confirm') {
          $('#auth-form').innerHTML = `<p class="sub" style="margin:8px 0 0;font-size:14.5px;color:var(--text-2)">
            ส่งลิงก์ยืนยันไปที่ <b>${esc(email)}</b> แล้ว กดลิงก์ในอีเมลเพื่อเปิดใช้บัญชี แล้วกลับมาเข้าสู่ระบบได้เลยครับ
            (ถ้าไม่เจอ ลองดูในโฟลเดอร์สแปม)</p>`;
          return;
        }
      }
      closeModal();
      toast(isLogin ? 'เข้าสู่ระบบแล้ว' : 'สมัครสมาชิกสำเร็จ');
    } catch (err) {
      errEl.textContent = err.message || 'เกิดข้อผิดพลาด';
      submitBtn.disabled = false;
    }
  });
}

const TABS = ['auction', 'profile', 'credit', 'feedback'];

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

/* ลิงก์แบบ #auction/<id>, #profile/<id>, #credit แชร์ลงกลุ่ม Facebook ได้ */
function route() {
  const [tab, arg] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  switchTab(tab || 'auction', arg || null);
  window.scrollTo(0, 0);
}
window.go = hash => {
  if (location.hash === '#' + hash) route(); else location.hash = hash;
};

/* ---------- boot ---------- */

/* รอให้ทุกสคริปต์ (seller-credit, auctions) โหลดเสร็จก่อน ไม่งั้นคนที่ยังไม่ล็อกอินจะเห็นหน้าว่าง */
async function init() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => window.go(t.dataset.tab)));
  window.addEventListener('hashchange', route);
  await refreshSession();
  route();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
