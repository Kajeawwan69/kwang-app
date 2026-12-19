/* 1) บังคับโดเมนหลัก  2) เปิดเว็บจากในแอป Line / Facebook / Instagram: แอปพวกนี้ล้างข้อมูลทุกครั้งที่ปิด ทำให้ต้องล็อกอินใหม่ตลอด
   - Line: ส่งต่อไปเปิดใน Safari/Chrome ให้อัตโนมัติ (Line รองรับพารามิเตอร์ openExternalBrowser=1)
   - Facebook/Instagram: บังคับเปิดนอกแอปไม่ได้ จึงขึ้นแถบแนะนำให้เปิดในเบราว์เซอร์ */
(() => {
  /* ใช้โดเมนเดียว liangduang.com เสมอ: ถ้าเข้าผ่าน www. หรือ *.pages.dev การล็อกอินจะถูกเก็บแยกกัน
     แล้วเปิดครั้งหน้าจะเหมือนหลุดออกจากระบบ */
  const h = location.hostname;
  if (h === 'www.liangduang.com' || /\.pages\.dev$/i.test(h)) {
    location.replace('https://liangduang.com' + location.pathname + location.search + location.hash);
    return;
  }
  const ua = navigator.userAgent || '';
  const isLine = / Line\//i.test(ua);
  const isFb = /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
  if (!isLine && !isFb) return;
  const q = new URLSearchParams(location.search);
  if (isLine && q.get('openExternalBrowser') !== '1') {
    q.set('openExternalBrowser', '1');
    location.replace(location.origin + location.pathname + '?' + q.toString() + location.hash);
    return;
  }
  const show = () => {
    if (document.getElementById('ld-inapp')) return;
    const bar = document.createElement('div');
    bar.id = 'ld-inapp';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:10px;right:10px;top:10px;z-index:10000;background:#172C20;color:#F5F4EC;border-radius:14px;padding:10px 12px;display:flex;gap:10px;align-items:center;font:14px/1.45 Kanit,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3)';
    const msg = document.createElement('span');
    msg.style.flex = '1';
    msg.textContent = 'เปิดผ่าน' + (isLine ? ' Line' : 'แอป Facebook') + ' จะต้องล็อกอินใหม่ทุกครั้ง แนะนำกด ⋯ แล้วเลือก "เปิดในเบราว์เซอร์" (Safari/Chrome)';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'คัดลอกลิงก์';
    copy.style.cssText = 'border:none;border-radius:999px;background:#D7B65B;color:#172C20;font:500 13px Kanit,system-ui,sans-serif;padding:7px 12px;flex:none';
    copy.addEventListener('click', async () => {
      const url = location.origin + location.pathname + location.hash;
      try { await navigator.clipboard.writeText(url); copy.textContent = 'คัดลอกแล้ว'; } catch { window.prompt('คัดลอกลิงก์นี้ไปเปิดใน Safari/Chrome', url); }
    });
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'ปิด');
    x.textContent = '×';
    x.style.cssText = 'border:none;background:none;color:#F5F4EC;font-size:20px;line-height:1;padding:0 2px;flex:none';
    x.addEventListener('click', () => bar.remove());
    bar.append(msg, copy, x);
    document.body.appendChild(bar);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();
