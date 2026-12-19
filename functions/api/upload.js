/* ตัวรับอัปโหลดรูปประมูล -> Cloudflare R2 (Cloudflare Pages Function: POST /api/upload)
   - เช็คว่าคนอัปโหลดล็อกอินแล้ว (ถาม Supabase ด้วย token ของเขา) และมีรหัส TWB (คนที่ลงประมูลได้เท่านั้น)
   - รับเฉพาะรูป webp / jpeg ไม่เกิน 1.5 MB (หน้าเว็บย่อรูปก่อนส่งอยู่แล้ว ปกติไม่ถึง 300 KB)
   - เก็บที่ R2 bucket ที่ผูกไว้ชื่อ IMAGES แล้วส่งลิงก์ https://img.liangduang.com/... กลับไป
   ตั้งค่าใน Cloudflare: Pages > kwang-app > Settings > Bindings > R2 bucket: ชื่อตัวแปร IMAGES */

const SUPABASE_URL = 'https://qkfdrvvlooojupvjjftm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YAgw6a31XoOnolEokxuvqg_oqz_WeSq'; // คีย์สาธารณะเดียวกับหน้าเว็บ
const PUBLIC_BASE = 'https://img.liangduang.com';
const MAX_BYTES = 1.5 * 1024 * 1024;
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

  const pr = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${user.id}&select=twb_code`, {
    headers: { Authorization: auth, apikey: supabaseKey },
  });
  const rows = pr.ok ? await pr.json().catch(() => []) : [];
  if (!rows[0] || !rows[0].twb_code) return json({ error: 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้' }, 403);

  // จำกัดจำนวนอัปโหลดต่อวัน: ชื่อไฟล์ขึ้นต้นด้วยเวลา จึงนับไฟล์ของคนนี้ที่ใหม่กว่า 24 ชม. ได้ตรงๆ
  const folder = `auction-images/${user.id}/`;
  const recent = await env.IMAGES.list({ prefix: folder, startAfter: folder + (Date.now() - 86400000), limit: DAILY_LIMIT });
  if (recent.objects.length >= DAILY_LIMIT) return json({ error: 'วันนี้อัปโหลดรูปครบจำนวนแล้ว ลองใหม่พรุ่งนี้' }, 429);

  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) return json({ error: 'รองรับเฉพาะรูป webp หรือ jpeg' }, 415);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BYTES) return json({ error: 'รูปใหญ่เกินไป' }, 413);
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > MAX_BYTES) return json({ error: 'รูปใหญ่เกินไป' }, 413);
  if (!looksLike(ext, new Uint8Array(body, 0, Math.min(12, body.byteLength)))) return json({ error: 'ไฟล์ไม่ใช่รูป' }, 415);

  const name = (request.headers.get('X-Name') || 'img').replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'img';
  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${folder}${Date.now()}-${rand}-${name}.${ext}`;
  await env.IMAGES.put(key, body, {
    httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
  });
  return json({ url: `${PUBLIC_BASE}/${key}` });
}

export const onRequest = () => json({ error: 'ใช้ POST เท่านั้น' }, 405);
