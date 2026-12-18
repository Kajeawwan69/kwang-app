-- ขอผูกรหัส TWB ต้องกรอกเบอร์โทรที่ใช้ตอนสมัครรหัสด้วย ให้แอดมินเช็คกับ Google Sheet ได้
-- รันใน Supabase SQL Editor หลังจาก sql/auctions.sql
--
-- เบอร์โทรเก็บแยกตารางจาก profiles เพราะ profiles ทุกคนอ่านได้
-- ตารางนี้อ่านได้เฉพาะเจ้าของคำขอ กับแอดมิน/ผู้ดูแล

create table if not exists public.twb_requests (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code text not null,
  phone text not null,
  created_at timestamptz not null default now()
);

alter table public.twb_requests enable row level security;

drop policy if exists "twb requests visible to owner and staff" on public.twb_requests;
create policy "twb requests visible to owner and staff" on public.twb_requests for select
using (
  user_id = auth.uid()
  or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator'))
);

-- อ่านได้อย่างเดียว เขียนผ่านฟังก์ชันด้านล่างเท่านั้น
revoke all on public.twb_requests from anon, authenticated;
grant select on public.twb_requests to authenticated;

drop function if exists public.request_twb_code(text);
create or replace function public.request_twb_code(code text, phone text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  code := upper(trim(code));
  if code !~ '^TWB[0-9A-Z-]{1,20}$' then raise exception 'รูปแบบรหัสไม่ถูกต้อง (เช่น TWB0123)'; end if;
  phone := regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g');
  if phone !~ '^0[0-9]{8,9}$' then raise exception 'เบอร์โทรไม่ถูกต้อง (เช่น 0812345678)'; end if;

  insert into public.twb_requests (user_id, code, phone) values (auth.uid(), code, phone)
  on conflict (user_id) do update set code = excluded.code, phone = excluded.phone, created_at = now();
  update public.profiles set twb_requested = code, twb_requested_at = now() where id = auth.uid();
end; $$;
grant execute on function public.request_twb_code(text, text) to authenticated;

-- อนุมัติ/ปฏิเสธ/ยกเลิก แล้วลบคำขอ (รวมเบอร์โทร) ทิ้ง
create or replace function public.set_twb_code(target_id uuid, code text)
returns void language plpgsql security definer set search_path = public as $$
declare caller_role text;
begin
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role is null or caller_role not in ('admin', 'moderator') then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  update public.profiles
     set twb_code = nullif(upper(trim(code)), ''), twb_requested = null, twb_requested_at = null
   where id = target_id;
  delete from public.twb_requests where user_id = target_id;
end; $$;
grant execute on function public.set_twb_code(uuid, text) to authenticated;
