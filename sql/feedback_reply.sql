-- ปุ่ม "ตอบกลับ" ในกล่องข้อความ (แท็บแจ้งข้อเสนอแนะ)
-- รันใน Supabase SQL Editor หลัง feedback.sql (รันซ้ำได้ ข้อมูลเดิมไม่ถูกแก้)
-- คำตอบอยู่ในแถวเดียวกับข้อความ จึงใช้สิทธิ์เดิม: เห็นเฉพาะคนที่ส่งข้อความนั้นกับแอดมิน/ผู้ดูแล

alter table public.feedback add column if not exists reply text;
alter table public.feedback add column if not exists replied_at timestamptz;
alter table public.feedback add column if not exists replied_by uuid references public.profiles(id) on delete set null;
alter table public.feedback add column if not exists reply_seen_at timestamptz;

alter table public.feedback drop constraint if exists feedback_reply_check;
alter table public.feedback add constraint feedback_reply_check check (char_length(reply) between 1 and 2000);

-- ใช้นับคำตอบที่สมาชิกยังไม่ได้อ่าน (จุดตัวเลขบนเมนู)
create index if not exists feedback_unseen_reply_idx on public.feedback (user_id)
  where reply is not null and reply_seen_at is null;

-- ตอบหรือแก้คำตอบ: ข้อความจะเป็น "จัดการแล้ว" และขึ้นเป็นคำตอบใหม่ฝั่งสมาชิก
create or replace function public.reply_feedback(p_id uuid, p_reply text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator')) then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  p_reply := btrim(coalesce(p_reply, ''), E' \t\r\n');
  if p_reply = '' then raise exception 'พิมพ์คำตอบก่อนครับ'; end if;
  if char_length(p_reply) > 2000 then raise exception 'คำตอบยาวเกิน 2000 ตัวอักษร'; end if;
  update public.feedback
     set reply = p_reply, replied_at = now(), replied_by = auth.uid(), reply_seen_at = null, status = 'จัดการแล้ว'
   where id = p_id;
  if not found then raise exception 'ไม่พบข้อความนี้'; end if;
end; $$;
revoke all on function public.reply_feedback(uuid, text) from public, anon;
grant execute on function public.reply_feedback(uuid, text) to authenticated;

-- สมาชิกเปิดอ่านแล้ว (ทำได้เฉพาะข้อความของตัวเอง)
create or replace function public.mark_feedback_replies_seen(p_ids uuid[])
returns void language sql security definer set search_path = public as $$
  update public.feedback set reply_seen_at = now()
   where id = any(p_ids) and user_id = auth.uid() and reply is not null and reply_seen_at is null;
$$;
revoke all on function public.mark_feedback_replies_seen(uuid[]) from public, anon;
grant execute on function public.mark_feedback_replies_seen(uuid[]) to authenticated;
