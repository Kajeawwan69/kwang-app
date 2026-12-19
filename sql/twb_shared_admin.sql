-- ให้รหัส TWBADMIN ใช้ร่วมกันได้หลายบัญชี (บัญชีแอดมิน) ส่วนรหัสอื่นยังห้ามซ้ำเหมือนเดิม
-- รันใน Supabase SQL Editor ครั้งเดียว
alter table public.profiles drop constraint if exists profiles_twb_code_key;
create unique index if not exists profiles_twb_code_uniq
  on public.profiles (twb_code)
  where twb_code <> 'TWBADMIN';
