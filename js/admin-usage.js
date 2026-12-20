/* การ์ด "การใช้งานระบบ" ในหน้าโปรไฟล์ของแอดมิน
   หลอดพลังบอกว่าใช้โควต้าฟรีของ Supabase ไปแค่ไหน ใกล้เต็มหรือยัง
   - ขนาดฐานข้อมูล / พื้นที่เก็บรูป / ผู้ใช้ที่ล็อกอินในรอบบิล: ระบบอ่านเองอัตโนมัติ (rpc admin_usage)
   - Cached Egress / Egress: ฐานข้อมูลอ่านเองไม่ได้ แอดมินกรอกจากหน้า Usage ของ Supabase แล้วระบบคำนวณแนวโน้มสิ้นรอบให้ */
(() => {
  'use strict';
  const CYCLE_DAY = 27;                 // รอบบิล Supabase ตัดทุกวันที่ 27
  const GB = 1024 ** 3;
  const LIMITS = { cached: 5, egress: 5, db: 0.5, storage: 1, mau: 50000 };
  const SUPABASE_URL = 'https://supabase.com/dashboard/project/qkfdrvvlooojupvjjftm';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const loc = () => window.LD_LOCALE || 'th-TH';

  function cycle(now = new Date()) {
    const start = new Date(now.getFullYear(), now.getMonth(), CYCLE_DAY);
    if (start > now) start.setMonth(start.getMonth() - 1);
    const end = new Date(start); end.setMonth(end.getMonth() + 1);
    return { start, end };
  }
  const fmt = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
  const level = pct => (pct >= 85 ? 'danger' : pct >= 60 ? 'warn' : 'ok');

  function bar({ icon, label, used, limit, unit, note, projected }) {
    const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
    const projPct = projected != null ? Math.min(100, (projected / limit) * 100) : null;
    const lv = level(Math.max(pct, projPct ?? 0));
    return `
      <div class="us-row us-${lv}">
        <div class="us-top"><span class="us-label"><i class="ph-fill ${icon}"></i>${label}</span>
          <span class="us-val"><b>${fmt(used)}</b> / ${fmt(limit)} ${unit} <em>${fmt(pct, 0)}%</em></span></div>
        <div class="us-track">${projPct != null ? `<span class="us-proj" style="width:${projPct}%"></span>` : ''}<span class="us-fill" style="width:${Math.max(pct, 1.5)}%"></span></div>
        ${note ? `<small class="us-note">${note}</small>` : ''}
      </div>`;
  }

  async function render(el) {
    const sb = window.sb;
    const { start, end } = cycle();
    el.innerHTML = '<div class="us-head"><h3><i class="ph-fill ph-gauge"></i>การใช้งานระบบ</h3></div><p class="us-sub">กำลังโหลด...</p>';
    let d;
    try {
      const { data, error } = await sb.rpc('admin_usage', { cycle_start: start.toISOString() });
      if (error) throw error;
      d = data;
    } catch (err) {
      el.innerHTML = `<div class="us-head"><h3><i class="ph-fill ph-gauge"></i>การใช้งานระบบ</h3></div>
        <p class="us-sub">โหลดตัวเลขการใช้งานไม่สำเร็จ: ${esc(err.message || err)}</p>`;
      return;
    }
    const totalDays = (end - start) / 864e5;
    const upd = new Date(d.manual_updated_at);
    const elapsed = Math.max(0.5, (upd - start) / 864e5);
    const hasManual = Number(d.cached_egress_gb) > 0 && upd >= start;
    const daysLeftF = Math.max(0, (end - upd) / 864e5);
    const proj = v => (hasManual ? (v / elapsed) * totalDays : null);
    /* แนวโน้ม: ใช้ค่าที่สูงกว่าระหว่าง อัตราเฉลี่ยทั้งรอบ กับ อัตราช่วงหลัง (เทียบกับที่กรอกครั้งก่อน ห่างกันอย่างน้อย 12 ชม.)
       คนเข้าเว็บเพิ่มขึ้นเร็ว อัตราเฉลี่ยทั้งรอบจะประเมินต่ำเกินไป */
    let cachedProj = proj(Number(d.cached_egress_gb));
    const prevAt = d.prev_updated_at ? new Date(d.prev_updated_at) : null;
    if (hasManual && prevAt && prevAt >= start && (upd - prevAt) >= 12 * 36e5) {
      const rate = (Number(d.cached_egress_gb) - Number(d.prev_cached_egress_gb)) / ((upd - prevAt) / 864e5);
      if (rate > 0) cachedProj = Math.max(cachedProj, Number(d.cached_egress_gb) + rate * daysLeftF);
    }
    const egressProj = proj(Number(d.egress_gb));
    const stale = !hasManual || (Date.now() - upd) > 2 * 864e5;
    const daysLeft = Math.max(0, Math.ceil((end - Date.now()) / 864e5));
    const dstr = x => x.toLocaleDateString(loc(), { day: 'numeric', month: 'short' });

    const rows = [
      bar({ icon: 'ph-image', label: 'โหลดรูป (Cached Egress)', used: Number(d.cached_egress_gb), limit: LIMITS.cached, unit: 'GB', projected: cachedProj,
        note: hasManual ? `คาดว่าสิ้นรอบจะใช้ราว ${fmt(cachedProj, 1)} GB` : 'ยังไม่ได้กรอกตัวเลขรอบนี้' }),
      bar({ icon: 'ph-arrows-down-up', label: 'ข้อมูลส่งออก (Egress)', used: Number(d.egress_gb), limit: LIMITS.egress, unit: 'GB', projected: egressProj,
        note: hasManual ? `คาดว่าสิ้นรอบจะใช้ราว ${fmt(egressProj, 2)} GB` : '' }),
      bar({ icon: 'ph-database', label: 'ฐานข้อมูล', used: d.db_bytes / GB, limit: LIMITS.db, unit: 'GB', note: 'อัปเดตอัตโนมัติ' }),
      bar({ icon: 'ph-folder-simple', label: 'พื้นที่เก็บรูป', used: d.storage_bytes / GB, limit: LIMITS.storage, unit: 'GB', note: `${fmt(d.storage_files, 0)} ไฟล์ · อัปเดตอัตโนมัติ` }),
      bar({ icon: 'ph-users-three', label: 'ผู้ใช้ที่ล็อกอินรอบนี้', used: d.mau, limit: LIMITS.mau, unit: 'คน', note: `สมาชิกทั้งหมด ${fmt(d.members, 0)} คน · อัปเดตอัตโนมัติ` }),
    ];
    const worst = Math.max(
      (Number(d.cached_egress_gb) / LIMITS.cached) * 100, ((cachedProj ?? 0) / LIMITS.cached) * 100,
      (Number(d.egress_gb) / LIMITS.egress) * 100, ((egressProj ?? 0) / LIMITS.egress) * 100,
      (d.db_bytes / GB / LIMITS.db) * 100, (d.storage_bytes / GB / LIMITS.storage) * 100, (d.mau / LIMITS.mau) * 100);
    const status = { ok: ['ph-check-circle', 'ปลอดภัย ยังห่างจากเพดานฟรี'], warn: ['ph-warning', 'เริ่มใกล้เพดาน ควรจับตา'], danger: ['ph-warning-octagon', 'ใกล้เต็มหรือคาดว่าจะเกินรอบนี้'] }[level(worst)];

    el.innerHTML = `
      <div class="us-head">
        <h3><i class="ph-fill ph-gauge"></i>การใช้งานระบบ</h3>
        <span class="us-badge us-${level(worst)}"><i class="ph-fill ${status[0]}"></i>${status[1]}</span>
      </div>
      <p class="us-sub">Supabase แพ็กฟรี · รอบบิล ${dstr(start)} – ${dstr(end)} · เหลืออีก ${daysLeft} วัน</p>
      ${rows.join('')}
      <form class="us-form" id="us-form">
        <div class="us-form-t">${stale ? '<i class="ph-fill ph-bell-ringing"></i>' : ''}อัปเดตตัวเลขโหลดรูป
          <small>${hasManual ? `อัปเดตล่าสุด ${upd.toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'ยังไม่เคยกรอกในรอบนี้'} · ดูตัวเลขได้ที่หน้า Usage ของ Supabase</small></div>
        <label>Cached Egress (GB)<input id="us-cached" type="number" step="0.001" min="0" inputmode="decimal" value="${hasManual ? esc(d.cached_egress_gb) : ''}" required></label>
        <label>Egress (GB)<input id="us-egress" type="number" step="0.001" min="0" inputmode="decimal" value="${hasManual ? esc(d.egress_gb) : ''}" required></label>
        <button type="submit" class="btn primary">บันทึก</button>
        <a class="us-link" href="${SUPABASE_URL}" target="_blank" rel="noopener"><i class="ph ph-arrow-square-out"></i>เปิด Supabase</a>
      </form>
      <div class="us-form" id="us-r2" style="display:none">
        <div class="us-form-t">ย้ายรูปเดิมไป Cloudflare R2
          <small id="us-r2-msg">รูปประมูลและรูปโปรไฟล์ที่ยังเก็บบน Supabase จะย้ายไป R2 ลดตัวเลขโหลดรูปของ Supabase (ไฟล์เดิมไม่ถูกลบ)</small></div>
        <button type="button" class="btn" id="us-r2-btn"><i class="ph ph-cloud-arrow-up"></i>ย้ายรูปไป R2</button>
      </div>
      <p class="us-foot"><i class="ph ph-info"></i>Supabase แพ็กฟรีไม่ตัดเงิน แต่ถ้าหลอดไหนเกิน 100% เว็บอาจถูกหยุดให้บริการ ส่วน Cloudflare ตั้งอีเมลเตือนไว้แล้วถ้ามีค่าใช้จ่าย</p>`;

    el.querySelector('#us-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      const { error } = await sb.rpc('set_usage_manual', {
        p_cached_egress_gb: Number(el.querySelector('#us-cached').value),
        p_egress_gb: Number(el.querySelector('#us-egress').value),
      });
      btn.disabled = false;
      if (error) { e.target.querySelector('.us-form-t small').textContent = 'บันทึกไม่สำเร็จ: ' + error.message; return; }
      render(el);
    });

    /* ปุ่มย้ายรูปไป R2 แสดงเฉพาะตอนที่ยังมีรูปค้างบน Supabase (เช่น ตอน R2 มีปัญหาแล้วระบบสำรองไปเก็บที่ Supabase) */
    sb.rpc('admin_storage_image_urls').then(({ data, error }) => {
      if (error || !Array.isArray(data) || !data.length) return;
      el.querySelector("#us-r2").style.display = "";
      el.querySelector('#us-r2-msg').textContent = `มีรูปค้างบน Supabase ${data.length} รูป กดย้ายไป R2 เพื่อลดตัวเลขโหลดรูปของ Supabase (ไฟล์เดิมไม่ถูกลบ)`;
    });

    el.querySelector('#us-r2-btn').addEventListener('click', async e => {
      const btn = e.currentTarget;
      const msg = el.querySelector('#us-r2-msg');
      btn.disabled = true;
      const skip = [];
      let moved = 0;
      try {
        const { data } = await sb.auth.getSession();
        const token = data && data.session && data.session.access_token;
        for (let round = 0; round < 50; round++) {
          msg.textContent = `กำลังย้าย... ย้ายแล้ว ${moved} รูป`;
          const res = await fetch('/api/migrate-images', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ skip }),
          });
          const out = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(out.error || res.status);
          moved += out.moved;
          skip.push(...out.failed);
          if (!out.remaining || (!out.moved && !out.failed.length)) break;
        }
        msg.textContent = `ย้ายเสร็จแล้ว ${moved} รูป` + (skip.length ? ` · ย้ายไม่ได้ ${skip.length} รูป (ไฟล์อาจถูกลบไปแล้ว)` : '');
      } catch (err) {
        msg.textContent = `ย้ายแล้ว ${moved} รูป แต่มีปัญหา: ${err.message || err}`;
      }
      btn.disabled = false;
    });
  }

  window.ldUsageCard = render;
})();
