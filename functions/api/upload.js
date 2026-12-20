/* ตัวรับอัปโหลดรูป -> Cloudflare R2 (Cloudflare Pages Function: POST /api/upload)
   - รูปประมูล (ค่าเริ่มต้น): เช็คว่าคนอัปโหลดล็อกอินแล้ว (ถาม Supabase ด้วย token ของเขา) และมีรหัส TWB (คนที่ลงประมูลได้เท่านั้น)
   - รูปโปรไฟล์ (header X-Kind: avatar): สมาชิกที่ล็อกอินทุกคน เก็บไว้แค่ 2 รูปล่าสุดต่อคน
   - รูปในกระทู้ (header X-Kind: forum): สมาชิกที่ล็อกอินทุกคน ไม่เกิน FORUM_DAILY_LIMIT รูปต่อวัน
   - รับเฉพาะรูป webp / jpeg ไม่เกิน 1.5 MB (หน้าเว็บย่อรูปก่อนส่งอยู่แล้ว ปกติไม่ถึง 300 KB)
   - เก็บที่ R2 bucket ที่ผูกไว้ชื่อ IMAGES แล้วส่งลิงก์ https://img.liangduang.com/... กลับไป
   ตั้งค่าใน Cloudflare: Pages > kwang-app > Settings > Bindings > R2 bucket: ชื่อตัวแปร IMAGES */

const SUPABASE_URL = 'https://qkfdrvvlooojupvjjftm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YAgw6a31XoOnolEokxuvqg_oqz_WeSq'; // คีย์สาธารณะเดียวกับหน้าเว็บ
const PUBLIC_BASE = 'https://img.liangduang.com';
const MAX_BYTES = 1.5 * 1024 * 1024;
const AVATAR_MAX_BYTES = 512 * 1024;   // รูปโปรไฟล์ย่อเหลือ 400px อยู่แล้ว ปกติไม่ถึง 60 KB
const AVATAR_DAILY_LIMIT = 20;
const FORUM_DAILY_LIMIT = 30;  // ตั้งกระทู้ได้กระทู้ละ 4 รูป + รูปในคำตอบ
const DAILY_LIMIT = 120; // ต่อคนต่อ 24 ชม. (ลงได้ราว 20 รายการ รายการละ 6 รูป) กันคนอัปโหลดรัวจนเปลืองพื้นที่
const TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

function looksLike(ext, b) {
  if (ext === 'jpg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  // RIFF....WEBP
  return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
         b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
}

export async function onRequestPost({ request, env }) {
  if (!env.IMAGES) return json({ error: 'ยังไม่ได้ผูก R2 bucket' }, 503);
  const supabaseUrl = env.SUPABASE_URL || SUPABASE_URL;   // ใช้ตอนทดสอบในเครื่องเท่านั้น
  const supabaseKey = env.SUPABASE_KEY || SUPABASE_KEY;

  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer [\w.-]+$/.test(auth)) return json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, 401);
  const who = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { Authorization: auth, apikey: supabaseKey } });
  if (!who.ok) return json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, 401);
  const user = await who.json().catch(() => null);
  if (!user || !/^[0-9a-f-]{36}$/.test(user.id || '')) return json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, 401);

  const kind = (request.headers.get('X-Kind') || '').toLowerCase();
  const avatar = kind === 'avatar';
  const forum = kind === 'forum';
  const folder = `${avatar ? 'avatars' : forum ? 'forum-images' : 'auction-images'}/${user.id}/`;
  // จำกัดจำนวนอัปโหลดต่อวัน: ชื่อไฟล์ขึ้นต้นด้วยเวลา จึงนับไฟล์ของคนนี้ที่ใหม่กว่า 24 ชม. ได้ตรงๆ
  const limit = avatar ? AVATAR_DAILY_LIMIT : forum ? FORUM_DAILY_LIMIT : DAILY_LIMIT;
  const recent = await env.IMAGES.list({ prefix: folder, startAfter: folder + (Date.now() - 86400000), limit });
  if (recent.objects.length >= limit) return json({ error: 'วันนี้อัปโหลดรูปครบจำนวนแล้ว ลองใหม่พรุ่งนี้' }, 429);

  if (!avatar && !forum) {
    const pr = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}&select=twb_code`, {
      headers: { Authorization: auth, apikey: supabaseKey },
    });
    const rows = pr.ok ? await pr.json().catch(() => []) : [];
    if (!rows[0] || !rows[0].twb_code) return json({ error: 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้' }, 403);
  }

  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) return json({ error: 'รองรับเฉพาะรูป webp หรือ jpeg' }, 415);
  const maxBytes = avatar ? AVATAR_MAX_BYTES : MAX_BYTES;
  if (Number(request.headers.get('Content-Length') || 0) > maxBytes) return json({ error: 'รูปใหญ่เกินไป' }, 413);
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > maxBytes) return json({ error: 'รูปใหญ่เกินไป' }, 413);
  if (!looksLike(ext, new Uint8Array(body, 0, Math.min(12, body.byteLength)))) return json({ error: 'ไฟล์ไม่ใช่รูป' }, 415);

  const name = (request.headers.get('X-Name') || 'img').replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'img';
  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${folder}${Date.now()}-${rand}-${name}.${ext}`;
  await env.IMAGES.put(key, body, {
    httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
  });
  if (avatar) {
    // รูปโปรไฟล์: ลบรูปเก่า เหลือไว้แค่รูปใหม่กับรูปก่อนหน้า 1 รูป (เผื่อบันทึกโปรไฟล์ไม่สำเร็จ ลิงก์เดิมยังใช้ได้)
    // ไฟล์ที่ย้ายมาจาก Supabase (avatar.jpg) ไม่ได้ขึ้นต้นด้วยเวลา จะเรียงอยู่ท้ายสุด จึงนับเป็นรูปเก่าที่สุด
    const all = await env.IMAGES.list({ prefix: folder, limit: 1000 });
    const isStamped = k => /^\d{13}-/.test(k.slice(folder.length));
    const keys = all.objects.map(o => o.key)
      .sort((a, b) => (isStamped(b) - isStamped(a)) || (a < b ? 1 : -1))
      .filter(k => k !== key);
    // เก็บรูปในช่วง 24 ชม. ไว้ด้วย ใช้นับจำนวนอัปโหลดต่อวัน
    const old = keys.slice(1).filter(k => !isStamped(k) || Number(k.slice(folder.length, folder.length + 13)) < Date.now() - 86400000);
    if (old.length) await env.IMAGES.delete(old);
  }
  return json({ url: `${PUBLIC_BASE}/${key}` });
}

export const onRequest = () => json({ error: 'ใช้ POST เท่านั้น' }, 405);
