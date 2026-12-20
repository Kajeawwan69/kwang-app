-- ปุ่ม "แจ้งเตือนคนโกง" ในแท็บรหัสซื้อขาย: สมาชิกโพสต์แจ้งคนโกงพร้อมรายละเอียดและหลักฐาน
-- รันใน Supabase SQL Editor (รันซ้ำได้) ต้องรัน forum.sql มาก่อน (ใช้ forum_is_staff / forum_image_ok)
--
-- - ทุกคนอ่านได้ (แชร์ลิงก์ลงกลุ่ม Facebook ได้) เขียนได้ผ่านฟังก์ชันด้านล่างเท่านั้น
-- - โพสต์ใหม่ขึ้นสถานะ "รอแอดมินตรวจสอบ" แอดมินเปลี่ยนเป็น "ยืนยันแล้ว" หรือ "เคลียร์แล้ว/ชี้แจงแล้ว" พร้อมหมายเหตุ
-- - คนที่ถูกแจ้งกด "ติดต่อแอดมินเพื่อชี้แจง" ได้ ข้อความเข้ากล่อง "แจ้งข้อเสนอแนะ" ของแอดมิน (ตาราง feedback เดิม)
-- - รูปหลักฐานอยู่ที่ Cloudflare R2 เหมือนรูปกระทู้ ฐานข้อมูลเก็บแค่ลิงก์
-- - จำกัด 3 โพสต์ต่อชั่วโมง กันสแปม

create table if not exists public.scam_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  scammer_name text not null check (char_length(scammer_name) between 2 and 120),
  scammer_facebook text check (char_length(scammer_facebook) <= 300),
  scammer_phone text check (char_length(scammer_phone) <= 40),
  scammer_bank text check (char_length(scammer_bank) <= 120),
  amount integer check (amount between 0 and 100000000),
  body text not null check (char_length(body) between 20 and 3000),
  image_urls text[] not null default '{}' check (coalesce(array_length(image_urls, 1), 0) <= 4),
  status text not null default 'pending' check (status in ('pending', 'verified', 'cleared')),
  admin_note text check (char_length(admin_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists scam_reports_recent_idx on public.scam_reports (created_at desc);
create index if not exists scam_reports_reporter_idx on public.scam_reports (reporter_id, created_at desc);

alter table public.scam_reports enable row level security;
drop policy if exists "scam reports readable by everyone" on public.scam_reports;
create policy "scam reports readable by everyone" on public.scam_reports for select using (true);

revoke all on public.scam_reports from anon, authenticated;
grant select on public.scam_reports to anon, authenticated;

create or replace function public.scam_create_report(
  p_name text, p_facebook text, p_phone text, p_bank text, p_amount integer, p_body text, p_image_urls text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid; u text;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'ไม่พบโปรไฟล์'; end if;
  p_name := trim(coalesce(p_name, ''));
  p_body := trim(coalesce(p_body, ''));
  p_facebook := nullif(trim(coalesce(p_facebook, '')), '');
  p_phone := nullif(trim(coalesce(p_phone, '')), '');
  p_bank := nullif(trim(coalesce(p_bank, '')), '');
  p_image_urls := coalesce(p_image_urls, '{}');
  if char_length(p_name) < 2 then raise exception 'กรอกชื่อคนที่โกง (ชื่อเฟซบุ๊ก/ชื่อจริง) อย่างน้อย 2 ตัวอักษร'; end if;
  if char_length(p_name) > 120 then raise exception 'ชื่อยาวเกิน 120 ตัวอักษร'; end if;
  if char_length(p_body) < 20 then raise exception 'เล่ารายละเอียดเพิ่มอีกนิดครับ (อย่างน้อย 20 ตัวอักษร)'; end if;
  if char_length(p_body) > 3000 then raise exception 'รายละเอียดยาวเกิน 3000 ตัวอักษร'; end if;
  if char_length(coalesce(p_facebook, '')) > 300 then raise exception 'ลิงก์เฟซบุ๊กยาวเกินไป'; end if;
  if char_length(coalesce(p_phone, '')) > 40 then raise exception 'เบอร์โทรยาวเกินไป'; end if;
  if char_length(coalesce(p_bank, '')) > 120 then raise exception 'เลขบัญชียาวเกินไป'; end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 100000000) then raise exception 'ยอดเงินไม่ถูกต้อง'; end if;
  if coalesce(array_length(p_image_urls, 1), 0) > 4 then raise exception 'แนบรูปได้ไม่เกิน 4 รูป'; end if;
  foreach u in array p_image_urls loop
    if not public.forum_image_ok(u) then raise exception 'ลิงก์รูปไม่ถูกต้อง'; end if;
  end loop;
  if (select count(*) from public.scam_reports where reporter_id = auth.uid() and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'แจ้งได้ไม่เกิน 3 โพสต์ต่อชั่วโมง ลองใหม่ภายหลังครับ';
  end if;
  insert into public.scam_reports (reporter_id, scammer_name, scammer_facebook, scammer_phone, scammer_bank, amount, body, image_urls)
  values (auth.uid(), p_name, p_facebook, p_phone, p_bank, p_amount, p_body, p_image_urls)
  returning id into new_id;
  return new_id;
end; $$;

-- คนแจ้งลบโพสต์ตัวเองได้ (เช่น เคลียร์กันได้แล้ว) แอดมิน/ผู้ดูแลลบได้ทุกโพสต์
create or replace function public.scam_delete_report(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.scam_reports where id = p_id and (reporter_id = auth.uid() or public.forum_is_staff());
  if not found then raise exception 'ลบได้เฉพาะโพสต์ของคุณเอง'; end if;
end; $$;

-- แอดมิน/ผู้ดูแล: เปลี่ยนสถานะและเขียนหมายเหตุ (เช่น ผลการชี้แจงของคนที่ถูกแจ้ง)
create or replace function public.scam_set_status(p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  if p_status not in ('pending', 'verified', 'cleared') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  p_note := nullif(trim(coalesce(p_note, '')), '');
  if char_length(coalesce(p_note, '')) > 1000 then raise exception 'หมายเหตุยาวเกิน 1000 ตัวอักษร'; end if;
  update public.scam_reports set status = p_status, admin_note = p_note, updated_at = now() where id = p_id;
  if not found then raise exception 'ไม่พบโพสต์นี้'; end if;
end; $$;

revoke all on function public.scam_create_report(text, text, text, text, integer, text, text[]) from public, anon;
revoke all on function public.scam_delete_report(uuid) from public, anon;
revoke all on function public.scam_set_status(uuid, text, text) from public, anon;
grant execute on function public.scam_create_report(text, text, text, text, integer, text, text[]) to authenticated;
grant execute on function public.scam_delete_report(uuid) to authenticated;
grant execute on function public.scam_set_status(uuid, text, text) to authenticated;
