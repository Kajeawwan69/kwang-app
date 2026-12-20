/* ย้ายรูปเดิมจาก Supabase Storage ไป Cloudflare R2 (Cloudflare Pages Function: POST /api/migrate-images)
   ใช้ได้เฉพาะแอดมิน กดจากการ์ด "การใช้งานระบบ" ในหน้าโปรไฟล์แอดมิน
   - ถามฐานข้อมูลว่ายังมีลิงก์รูปไหนชี้ไป Supabase Storage (rpc admin_storage_image_urls)
   - คัดลอกไฟล์ไป R2 ที่ตำแหน่งเดิม เช่น auction-images/<id>/<ไฟล์> แล้วเปลี่ยนลิงก์ในฐานข้อมูล (rpc admin_swap_image_urls)
   - ไฟล์เดิมบน Supabase ไม่ได้ลบ ลิงก์เก่าที่ใครเคยแชร์ไว้ยังเปิดได้
   ทำทีละ BATCH รูปต่อครั้ง (Cloudflare จำกัดการเรียกออกไปข้างนอกต่อหนึ่งคำขอ) หน้าเว็บจะเรียกซ้ำจนครบ */

const SUPABASE_URL = 'https://qkfdrvvlooojupvjjftm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YAgw6a31XoOnolEokxuvqg_oqz_WeSq'; // คีย์สาธารณะเดียวกับหน้าเว็บ
const PUBLIC_BASE = 'https://img.liangduang.com';
const BATCH = 40;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export async function onRequestPost({ request, env }) {
  if (!env.IMAGES) return json({ error: 'ยังไม่ได้ผูก R2 bucket' }, 503);
  const supabaseUrl = env.SUPABASE_URL || SUPABASE_URL;
  const supabaseKey = env.SUPABASE_KEY || SUPABASE_KEY;
  const storagePrefix = `${supabaseUrl}/storage/v1/object/public/`;

  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer [\w.-]+$/.test(auth)) return json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, 401);
  const headers = { Authorization: auth, apikey: supabaseKey, 'Content-Type': 'application/json' };
  const rpc = (fn, body = {}) => fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });

  // ฟังก์ชันในฐานข้อมูลเช็คเองว่าคนเรียกเป็นแอดมิน ถ้าไม่ใช่จะตอบ error กลับมา
  const listRes = await rpc('admin_storage_image_urls');
  if (!listRes.ok) {
    const err = await listRes.json().catch(() => ({}));
    return json({ error: err.message || 'ไม่มีสิทธิ์ หรือยังไม่ได้รัน sql/move_images_to_r2.sql' }, 403);
  }
  const all = (await listRes.json().catch(() => [])) || [];
  // รูปที่ย้ายไม่ได้ (เช่นไฟล์ถูกลบไปแล้ว) หน้าเว็บส่งกลับมาใน skip จะได้ไม่วนทำซ้ำ
  const body = await request.json().catch(() => ({}));
  const skip = new Set((Array.isArray(body.skip) ? body.skip : []).map(String));
  const pending = all.filter(u => !skip.has(u));
  const todo = pending.slice(0, BATCH);

  const oldUrls = [], newUrls = [], failed = [];
  for (const url of todo) {
    const m = typeof url === 'string' && url.startsWith(storagePrefix)
      ? url.slice(storagePrefix.length).split(/[?#]/)[0].match(/^(auction-images|avatars)\/[0-9a-f-]{36}\/[\w.-]+$/)
      : null;
    if (!m || m[0].includes('..')) { failed.push(url); continue; }
    const key = m[0];
    try {
      if (!(await env.IMAGES.head(key))) {
        const res = await fetch(`${storagePrefix}${key}`);
        if (!res.ok) { failed.push(url); continue; }
        const type = (res.headers.get('Content-Type') || 'image/jpeg').split(';')[0];
        await env.IMAGES.put(key, await res.arrayBuffer(), {
          httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
        });
      }
      oldUrls.push(url);
      newUrls.push(`${PUBLIC_BASE}/${key}`);
    } catch {
      failed.push(url);
    }
  }

  let swapped = 0;
  if (oldUrls.length) {
    const sw = await rpc('admin_swap_image_urls', { p_old: oldUrls, p_new: newUrls });
    if (!sw.ok) {
      const err = await sw.json().catch(() => ({}));
      return json({ error: 'คัดลอกรูปแล้ว แต่เปลี่ยนลิงก์ไม่สำเร็จ: ' + (err.message || sw.status) }, 500);
    }
    swapped = await sw.json().catch(() => 0);
  }
  return json({ moved: oldUrls.length, rows: swapped, failed, remaining: pending.length - todo.length });
}

export const onRequest = () => json({ error: 'ใช้ POST เท่านั้น' }, 405);
