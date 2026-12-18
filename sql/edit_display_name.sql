-- ให้สมาชิกแก้ "ชื่อที่แสดง" ของตัวเองได้ (ความยาวไม่เกิน 60 ตัวอักษร ตาม security_hardening.sql)
grant update (display_name) on public.profiles to authenticated;
