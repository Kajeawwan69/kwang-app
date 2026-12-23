/* ลบรูปของโพสต์ขายที่จบแล้วออกจาก Cloudflare R2 (Cloudflare Pages Function: POST /api/clean-photos)
   ฐานข้อมูลเรียกเองวันละครั้ง (sql/listings_cleanup.sql)
   ไม่รับข้อมูลจากคนเรียก: รายการรูปมาจากฐานข้อมูลเท่านั้น ใครเรียกเพิ่มก็ได้ผลเท่าเดิม จึงไม่ต้องมีรหัสลับ */

const SUPABASE_URL = 'https://qkfdrvvlooojupvjjftm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YAgw6a31XoOnolEokxuvqg_oqz_WeSq'; // คีย์สาธารณะเดียวกับหน้าเว็บ
const PHOTO = /^https:\/\/img\.liangduang\.com\/(auction-images\/[0-9a-f-]{36}\/[\w-]+\.(?:webp|jpg))$/;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export async function onRequestPost({ env }) {
  if (!env.IMAGES) return json({ error: 'ยังไม่ได้ผูก R2 bucket' }, 503);
  const key = env.SUPABASE_KEY || SUPABASE_KEY;
  const res = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/listing_photos_to_delete`, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: '{}',
  });
  if (!res.ok) return json({ error: 'อ่านรายการรูปไม่สำเร็จ' }, 502);
  const urls = await res.json();
  const keys = (Array.isArray(urls) ? urls : []).map(u => (String(u).match(PHOTO) || [])[1]).filter(Boolean).slice(0, 1000);
  if (keys.length) await env.IMAGES.delete(keys);
  return json({ deleted: keys.length });
}

export const onRequest = () => json({ error: 'ใช้ POST เท่านั้น' }, 405);
