/* สลับภาษา ไทย / English
   แปลข้อความบนหน้าจอตอนแสดงผล (ไม่ต้องแก้โค้ดทุกไฟล์): ตัวเลข ราคา และข้อความในเครื่องหมายคำพูด
   ถูกแทนด้วย {0} {1}... ก่อนค้นในพจนานุกรม (js/i18n-en.js) แล้วเติมกลับ
   ข้อความที่สมาชิกพิมพ์เอง (ชื่อรายการ รายละเอียด รีวิว) ไม่ถูกแปล */
(() => {
  'use strict';
  const KEY = 'ld-lang';
  let lang = 'th';
  try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'th'; } catch {}
  window.LD_LANG = lang;
  window.LD_LOCALE = lang === 'en' ? 'en-GB' : 'th-TH';
  document.documentElement.lang = lang;

  const TH = /[\u0E00-\u0E7F]/;
  const PH = /"[^"]*"|“[^”]*”|฿[\d,]+(?:\.\d+)?|\+?\d[\d,.:]*/g;
  function norm(text) {
    const vals = [];
    const key = text.replace(/\s+/g, ' ').trim().replace(PH, m => `{${vals.push(m) - 1}}`);
    return { key, vals };
  }
  const missing = new Set();
  function tr(text) {
    if (!text || !TH.test(text)) return null;
    const dict = window.LD_EN || {};
    const { key, vals } = norm(text);
    if (!TH.test(key)) return null; /* แปลแล้ว เหลือไทยแค่ในชื่อที่สมาชิกตั้ง */
    const en = dict[key];
    if (en == null) {
      /* ข้อความแบบ "หัวเรื่อง: ข้อความ error" แปลทีละส่วน */
      const i = text.indexOf(': ');
      if (i > 0) { const a = tr(text.slice(0, i + 1)), b = tr(text.slice(i + 2)); if (a || b) return (a || text.slice(0, i + 1)) + ' ' + (b || text.slice(i + 2)); }
      missing.add(key); return null;
    }
    const lead = text.match(/^\s*/)[0], tail = text.match(/\s*$/)[0];
    return lead + en.replace(/\{(\d+)\}/g, (_, i) => vals[i] ?? '') + tail;
  }
  window.ldT = s => (lang === 'en' && tr(s)) || s;
  window.ldMissing = () => [...missing];
  window.ldNorm = norm;

  const ATTRS = ['placeholder', 'aria-label', 'title'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);
  function walk(root) {
    if (root.nodeType === 3) { const out = tr(root.nodeValue); if (out != null && out !== root.nodeValue) root.nodeValue = out; return; }
    if (root.nodeType !== 1 || SKIP.has(root.tagName) || root.closest('[data-no-tr]')) return;
    for (const a of ATTRS) {
      const v = root.getAttribute(a);
      if (v) { const out = tr(v); if (out != null && out !== v) root.setAttribute(a, out); }
    }
    if (root.tagName === 'INPUT' && /^(button|submit)$/i.test(root.type) && root.value) { const out = tr(root.value); if (out) root.value = out; }
    if (root.tagName === 'TEXTAREA') return; /* แปลแค่ placeholder ไม่แตะข้อความที่พิมพ์ไว้ */
    for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  }

  function toggle() {
    if (document.getElementById('ld-lang')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'ld-lang'; b.setAttribute('data-no-tr', '');
    b.textContent = lang === 'en' ? 'ภาษาไทย' : 'EN';
    b.setAttribute('aria-label', lang === 'en' ? 'เปลี่ยนเป็นภาษาไทย' : 'Switch to English');
    b.style.cssText = 'border:1px solid rgba(215,182,91,.55);background:transparent;color:#E8CF8E;border-radius:999px;padding:6px 12px;font:500 13px Kanit,system-ui,sans-serif;cursor:pointer;white-space:nowrap';
    b.addEventListener('click', () => { try { localStorage.setItem(KEY, lang === 'en' ? 'th' : 'en'); } catch {} location.reload(); });
    const slot = document.querySelector('.topnav .auth-slot');
    const cta = document.querySelector('.topnav .nav-cta');
    if (slot) { slot.parentNode.insertBefore(b, slot); b.style.marginLeft = 'auto'; slot.style.marginLeft = '10px'; }
    else if (cta) { cta.style.marginLeft = '10px'; cta.parentNode.insertBefore(b, cta); b.style.marginLeft = 'auto'; }
    else { b.style.cssText += ';position:fixed;left:12px;bottom:12px;z-index:9998;background:#172C20'; document.body.appendChild(b); }
  }

  function start() {
    toggle();
    if (lang !== 'en') return;
    document.title = tr(document.title) || document.title;
    walk(document.body);
    new MutationObserver(ms => {
      for (const m of ms) {
        if (m.type === 'characterData') walk(m.target);
        else if (m.type === 'attributes') walk(m.target);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    const c = window.confirm.bind(window), p = window.prompt.bind(window);
    window.confirm = m => c(window.ldT(m));
    window.prompt = (m, d) => p(window.ldT(m), d);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
