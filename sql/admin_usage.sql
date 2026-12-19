-- การ์ดหลอดการใช้งานระบบ ในหน้าโปรไฟล์แอดมิน
-- อ่านตัวเลขการใช้งานจากฐานข้อมูลเอง (ขนาดฐานข้อมูล, พื้นที่เก็บรูป, ผู้ใช้ที่ล็อกอินในรอบบิล)
-- ส่วน Cached Egress ฐานข้อมูลอ่านเองไม่ได้ แอดมินกรอกตัวเลขจากหน้า Usage ของ Supabase แล้วระบบคำนวณแนวโน้มให้
-- รันใน Supabase SQL Editor ครั้งเดียว

create table if not exists public.site_usage_manual (
  id int primary key default 1 check (id = 1),
  cached_egress_gb numeric not null default 0,
  egress_gb numeric not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  prev_cached_egress_gb numeric,           -- ค่าครั้งก่อน ใช้คำนวณอัตราการใช้ช่วงหลัง
  prev_updated_at timestamptz
);
alter table public.site_usage_manual add column if not exists prev_cached_egress_gb numeric;
alter table public.site_usage_manual add column if not exists prev_updated_at timestamptz;
alter table public.site_usage_manual enable row level security;  -- ไม่มี policy: อ่าน/เขียนผ่านฟังก์ชันด้านล่างเท่านั้น
insert into public.site_usage_manual (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_usage(cycle_start timestamptz)
returns json language plpgsql security definer set search_path = public as $$
declare r json; caller_role text;
begin
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role is null or caller_role not in ('admin', 'moderator') then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  select json_build_object(
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
    'storage_files', (select count(*) from storage.objects),
    'mau', (select count(*) from auth.users where last_sign_in_at >= cycle_start),
    'members', (select count(*) from public.profiles),
    'cached_egress_gb', m.cached_egress_gb,
    'egress_gb', m.egress_gb,
    'manual_updated_at', m.updated_at,
    'prev_cached_egress_gb', m.prev_cached_egress_gb,
    'prev_updated_at', m.prev_updated_at
  ) into r from public.site_usage_manual m where m.id = 1;
  return r;
end; $$;
revoke all on function public.admin_usage(timestamptz) from public, anon;
grant execute on function public.admin_usage(timestamptz) to authenticated;

create or replace function public.set_usage_manual(p_cached_egress_gb numeric, p_egress_gb numeric)
returns void language plpgsql security definer set search_path = public as $$
declare caller_role text;
begin
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role is null or caller_role not in ('admin', 'moderator') then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  if p_cached_egress_gb is null or p_cached_egress_gb < 0 or p_cached_egress_gb > 10000
     or p_egress_gb is null or p_egress_gb < 0 or p_egress_gb > 10000 then
    raise exception 'ตัวเลขไม่ถูกต้อง';
  end if;
  update public.site_usage_manual
     set prev_cached_egress_gb = cached_egress_gb, prev_updated_at = updated_at,
         cached_egress_gb = p_cached_egress_gb, egress_gb = p_egress_gb, updated_at = now(), updated_by = auth.uid()
   where id = 1;
end; $$;
revoke all on function public.set_usage_manual(numeric, numeric) from public, anon;
grant execute on function public.set_usage_manual(numeric, numeric) to authenticated;
