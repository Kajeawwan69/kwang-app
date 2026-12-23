/* โปสเตอร์แจ้งเตือน "แมลงคุ้มครอง ห้ามมีไว้ครอบครอง"
   - เด้งขึ้นครั้งแรกที่เข้าเว็บ (ครั้งละ 1 รอบต่อการเปิดเบราว์เซอร์)
   - หน้าประมูลเรียก window.ldNotice.banner() เพื่อวางแถบเตือนไว้บนรายการ */
(() => {
'use strict';
const IMG = 'img/protected-insects.jpg';
const KEY = 'ld-notice-seen';

const css = `
.ldn-overlay{position:fixed;inset:0;z-index:9999;background:rgba(13,24,17,.72);display:flex;align-items:center;justify-content:center;padding:16px;animation:ldn-fade .2s ease}
.ldn-box{background:#F5F4EC;color:#172C20;border-radius:20px;max-width:520px;width:100%;max-height:calc(100vh - 32px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35);font-family:'Kanit',system-ui,sans-serif}
.ldn-head{padding:16px 18px 10px;display:flex;gap:10px;align-items:flex-start}
.ldn-head i{font-size:26px;color:#c0392b;flex:none;margin-top:2px}
.ldn-head b{display:block;font-size:18px;font-weight:600;line-height:1.3}
.ldn-head small{display:block;font-size:13.5px;color:#4A5A4F;line-height:1.5;margin-top:2px}
.ldn-img{overflow:auto;padding:0 14px;flex:1;min-height:0}
.ldn-img img{display:block;width:100%;height:auto;border-radius:12px;border:1px solid rgba(23,44,32,.16)}
.ldn-foot{padding:12px 18px 16px;display:flex;gap:10px;align-items:center}
.ldn-foot span{flex:1;font-size:12px;color:#4A5A4F;line-height:1.4}
.ldn-ok{border:none;border-radius:999px;background:#2F5C40;color:#F5F4EC;font:500 15px 'Kanit',system-ui,sans-serif;padding:10px 22px;cursor:pointer}
.ldn-ok:hover{background:#172C20}
.ldn-banner{display:flex;gap:12px;align-items:center;width:100%;text-align:left;margin:0 0 16px;padding:10px 14px 10px 10px;border-radius:16px;border:1px solid #e3b4ae;background:#fdf1ef;color:#7a2318;cursor:pointer;font:inherit}
.ldn-banner:hover{border-color:#c0392b}
.ldn-banner img{width:46px;height:62px;object-fit:cover;object-position:top;border-radius:8px;flex:none}
.ldn-banner b{display:block;font-size:15px;font-weight:600}
.ldn-banner small{display:block;font-size:12.5px;color:#8f4a40;line-height:1.45}
.ldn-banner .ph-caret-right{margin-left:auto;font-size:18px;flex:none}
@keyframes ldn-fade{from{opacity:0}to{opacity:1}}`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

function open() {
  if (document.querySelector('.ldn-overlay')) return;
  const ov = document.createElement('div');
  ov.className = 'ldn-overlay';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'แจ้งเตือนแมลงคุ้มครอง');
  ov.innerHTML = `
    <div class="ldn-box">
      <div class="ldn-head"><i class="ph-fill ph-warning-octagon"></i><div>
        <b>แจ้งเตือน: แมลงคุ้มครอง ห้ามมีไว้ครอบครอง</b>
        <small>แมลง 20 ชนิดในภาพเป็นสัตว์ป่าคุ้มครองตาม พ.ร.บ.สงวนและคุ้มครองสัตว์ป่า พ.ศ. 2562 ห้ามล่า ห้ามครอบครอง และห้ามซื้อขาย รวมถึงห้ามโพสต์ขายและลงประมูลบนเว็บนี้</small>
      </div></div>
      <div class="ldn-img"><img src="${IMG}" alt="โปสเตอร์แมลงคุ้มครอง 20 ชนิด: ผีเสื้อกลางคืน 4 ชนิด ด้วง 4 ชนิด และผีเสื้อกลางวัน 12 ชนิด"></div>
      <div class="ldn-foot"><span>ภาพจากกลุ่มงานวิจัยกีฏวิทยาและจุลชีววิทยาป่าไม้ สำนักวิจัยการอนุรักษ์ป่าไม้และพันธุ์พืช</span>
        <button type="button" class="ldn-ok">รับทราบ</button></div>
    </div>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); try { sessionStorage.setItem(KEY, '1'); } catch {} };
  const onKey = e => { if (e.key === 'Escape') close(); };
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
  ov.querySelector('.ldn-ok').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  ov.querySelector('.ldn-ok').focus();
}

function banner() {
  return `<button type="button" class="ldn-banner" data-ldn-open>
    <img src="${IMG}" alt="" loading="lazy">
    <span><b>ห้ามขายหรือลงประมูลแมลงคุ้มครอง 20 ชนิด</b>
      <small>รวมด้วงกว่างดาว ด้วงคีมยีราฟ ด้วงดินขอบทองแดง ด้วงดินปีกแผ่น · กดดูรายชื่อทั้งหมด</small></span>
    <i class="ph ph-caret-right"></i></button>`;
}
document.addEventListener('click', e => { if (e.target.closest('[data-ldn-open]')) open(); });

let seen = false;
try { seen = sessionStorage.getItem(KEY) === '1'; } catch {}
if (!seen) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open); else open();
}

window.ldNotice = { open, banner };
})();
