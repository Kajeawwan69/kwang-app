/* ลิงก์แชร์แบบสั้น (Cloudflare Pages Function)
     /a/<รหัส> = ประมูล   /m/<รหัส> = ตลาด   /t/<รหัส> = กระทู้
   <รหัส> คือ 10 ตัวแรกของ id (ไม่มีขีด) หรือ id เต็มก็ได้
   Line / Facebook อ่านส่วนหลัง # ไม่ได้ จึงต้องมีหน้านี้ไว้บอกรูป ชื่อ และราคาของรายการ
   คนที่กดลิงก์จะถูกส่งต่อไปหน้าเดิม /community#auction/<id> ทันที */

const SUPABASE_URL = 'https://qkfdrvvlooojupvjjftm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YAgw6a31XoOnolEokxuvqg_oqz_WeSq'; // คีย์สาธารณะเดียวกับหน้าเว็บ
const SITE = 'https://liangduang.com';
const DEFAULT_IMAGE = `${SITE}/img/og-image.jpg`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baht = n => '฿' + Number(n || 0).toLocaleString('en-US');
const when = d => {
  const part = o => new Date(d).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', ...o });
  return `${part({ day: 'numeric', month: 'short' })} ${part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} น.`;
};
const clip = (s, n) => {
  const chars = [...String(s || '').replace(/\s+/g, ' ').trim()];
  return chars.length > n ? chars.slice(0, n).join('') + '…' : chars.join('');
};

/* Line เก็บตัวอย่างลิงก์ไว้นาน ราคาจึงต้องบอกเวลากำกับเสมอ ไม่ใช้คำว่า "ราคาตอนนี้" */
function auctionText(a) {
  if (a.cancelled) return { title: `ยกเลิกแล้ว: ${a.title}`, desc: 'รายการประมูลนี้ถูกยกเลิก' };
  if (Date.now() >= new Date(a.ends_at).getTime()) {
    return { title: `ปิดประมูลแล้ว: ${a.title}`, desc: a.bid_count ? `จบที่ ${baht(a.current_price)}` : 'ไม่มีคนบิด' };
  }
  const price = a.bid_count ? `${baht(a.current_price)} เมื่อ ${when(Date.now())}` : `เริ่มต้น ${baht(a.start_price)}`;
  return { title: `ประมูล: ${a.title}`, desc: `${price} · ปิด ${when(a.ends_at)} · กดดูราคาล่าสุด` };
}

const KINDS = {
  a: {
    table: 'auctions', tab: 'auction', name: 'ประมูลด้วง',
    select: 'id,title,image_url,image_urls,start_price,current_price,bid_count,ends_at,cancelled',
    text: auctionText,
  },
  m: {
    table: 'listings', tab: 'market', name: 'ตลาดด้วง',
    select: 'id,title,image_url,image_urls,price,status',
    text: l => (l.status === 'active'
      ? { title: `ขาย: ${l.title}`, desc: `ราคา ${baht(l.price)} · กดดูรายละเอียดและทักผู้ขาย` }
      : { title: `ปิดการขายแล้ว: ${l.title}`, desc: 'ดูรายการอื่นได้ในตลาด LIANGDUANG' }),
  },
  t: {
    table: 'forum_threads', tab: 'forum', name: 'กระทู้คนเลี้ยงด้วง',
    select: 'id,title,excerpt,image_urls',
    text: t => ({ title: t.title, desc: clip(t.excerpt, 120) || 'อ่านและตอบกระทู้นี้ที่ LIANGDUANG' }),
  },
};

/* 10 ตัวแรกของ id -> ช่วง id ที่ขึ้นต้นเหมือนกัน (ค้นด้วย index ได้ ไม่ต้องเพิ่มคอลัมน์) */
function idRange(raw) {
  const hex = String(raw || '').toLowerCase().replace(/-/g, '');
  if (!/^(?:[0-9a-f]{10}|[0-9a-f]{32})$/.test(hex)) return null;
  const uuid = fill => hex.padEnd(32, fill).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return [uuid('0'), uuid('f')];
}

async function findItem(kind, raw, env) {
  const range = idRange(raw);
  if (!range) return null;
  const q = new URLSearchParams({ select: kind.select, limit: '2' });
  q.append('id', `gte.${range[0]}`);
  q.append('id', `lte.${range[1]}`);
  const res = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/${kind.table}?${q}`, {
    headers: { apikey: env.SUPABASE_KEY || SUPABASE_KEY },
  });
  if (!res.ok) throw new Error(`supabase ${res.status}`);
  const rows = await res.json();
  return rows.length === 1 ? rows[0] : null; // รหัสสั้นชนกัน (แทบเป็นไปไม่ได้): พาไปหน้ารวมแทน ไม่เดา
}

/* บางแอปแสดงรูป webp ในตัวอย่างลิงก์ไม่ได้ จึงเลือก jpg ก่อนถ้ามี */
function pickImage(item) {
  const all = [(item.image_urls || [])[0], item.image_url].filter(u => /^https:\/\//i.test(u || ''));
  return all.find(u => /\.jpe?g$/i.test(u)) || all[0] || DEFAULT_IMAGE;
}

export async function sharePage(key, { params, env }) {
  const kind = KINDS[key];
  let item = null, failed = false;
  try { item = await findItem(kind, params.id, env); } catch { failed = true; }

  const { title, desc } = item ? kind.text(item)
    : { title: `${kind.name} — LIANGDUANG`, desc: failed ? 'กดเพื่อเปิดดูที่ LIANGDUANG' : 'ไม่พบรายการนี้ อาจถูกลบไปแล้ว' };
  const image = item ? pickImage(item) : DEFAULT_IMAGE;
  const target = `/community#${kind.tab}${item ? '/' + item.id : ''}`;
  const url = item ? `${SITE}/${key}/${item.id.replace(/-/g, '').slice(0, 10)}` : `${SITE}/community`;

  const html = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="LIANGDUANG">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary_large_image">
<script>location.replace(${JSON.stringify(target)});</script>
</head>
<body style="font-family:system-ui,sans-serif;background:#F5F4EC;color:#172C20;padding:24px">
<p>${esc(title)}</p>
<p><a href="${esc(target)}" style="color:#1F4530">เปิดดูที่ LIANGDUANG</a></p>
</body>
</html>`;
  return new Response(html, {
    status: item || failed ? 200 : 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
