-- แท็บ "แจ้งข้อเสนอแนะ": สมาชิกส่งข้อความถึงแอดมิน
-- รันใน Supabase SQL Editor (รันซ้ำได้)
-- ผู้ส่งเห็นเฉพาะของตัวเอง แอดมิน/ผู้ดูแลเห็นทั้งหมด ส่งได้ไม่เกิน 5 ข้อความต่อชั่วโมง (กันสแปม)

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in ('ข้อเสนอแนะ', 'แจ้งปัญหาการใช้งาน', 'แจ้งผู้ใช้ที่น่าสงสัย', 'อื่นๆ')),
  message text not null check (char_length(message) between 5 and 1000),
  status text not null default 'ใหม่' check (status in ('ใหม่', 'จัดการแล้ว')),
  created_at timestamptz not null default now()
);
create index if not exists feedback_created_idx on public.feedback (created_at desc);

alter table public.feedback enable row level security;
drop policy if exists "feedback visible to sender and staff" on public.feedback;
create policy "feedback visible to sender and staff" on public.feedback for select
using (
  user_id = auth.uid()
  or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator'))
);

-- อ่านได้อย่างเดียว เขียนผ่านฟังก์ชันด้านล่างเท่านั้น
revoke all on public.feedback from anon, authenticated;
grant select on public.feedback to authenticated;

create or replace function public.submit_feedback(p_category text, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'ไม่พบโปรไฟล์'; end if;
  p_message := trim(coalesce(p_message, ''));
  if char_length(p_message) < 5 then raise exception 'เขียนรายละเอียดอีกนิดครับ (อย่างน้อย 5 ตัวอักษร)'; end if;
  if char_length(p_message) > 1000 then raise exception 'ข้อความยาวเกิน 1000 ตัวอักษร'; end if;
  if (select count(*) from public.feedback where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'ส่งได้ไม่เกิน 5 ข้อความต่อชั่วโมง ลองใหม่ภายหลังครับ';
  end if;
  insert into public.feedback (user_id, category, message) values (auth.uid(), p_category, p_message);
end; $$;
grant execute on function public.submit_feedback(text, text) to authenticated;

create or replace function public.set_feedback_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator')) then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  update public.feedback set status = p_status where id = p_id;
end; $$;
grant execute on function public.set_feedback_status(uuid, text) to authenticated;
