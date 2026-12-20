-- แท็บ "กระทู้": ห้องด้วงกว่าง / ห้องด้วงคีม / ห้องด้วงดอกไม้ ไว้แชร์ข้อมูลการเลี้ยง เทคนิค และถามปัญหา
-- รันใน Supabase SQL Editor (รันซ้ำได้)
--
-- ออกแบบให้ประหยัดโควตา Supabase แผนฟรี:
--   - เก็บแค่ข้อความ รูปทั้งหมดอยู่ที่ Cloudflare R2 (img.liangduang.com) ฐานข้อมูลเก็บแค่ลิงก์
--   - หน้ารายการดึงแค่ excerpt (160 ตัวอักษรแรก) ไม่ดึงเนื้อหาเต็ม และดึงทีละ 20 กระทู้
--   - นับจำนวนคำตอบเก็บไว้ในแถวกระทู้เลย (reply_count) ไม่ต้อง count ทุกครั้งที่เปิดหน้า
--   - ไม่มี realtime ไม่มีการดึงข้อมูลซ้ำอัตโนมัติ
--   - จำกัดจำนวนโพสต์ต่อชั่วโมง กันสแปมจนฐานข้อมูลบวม
-- ทุกคนอ่านได้ (รวมคนที่ยังไม่ล็อกอิน แชร์ลิงก์ลงกลุ่ม Facebook ได้) เขียนได้ผ่านฟังก์ชันด้านล่างเท่านั้น

create table if not exists public.forum_threads (
  id uuid primary key default gen_random_uuid(),
  room text not null check (room in ('rhino', 'stag', 'flower')),
  kind text not null default 'share' check (kind in ('share', 'tip', 'question')),
  author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 5 and 120),
  body text not null check (char_length(body) between 10 and 5000),
  excerpt text generated always as (left(body, 160)) stored,
  image_urls text[] not null default '{}' check (coalesce(array_length(image_urls, 1), 0) <= 4),
  reply_count integer not null default 0,
  last_activity_at timestamptz not null default now(),
  pinned boolean not null default false,
  locked boolean not null default false,
  solved boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists forum_threads_room_idx on public.forum_threads (room, pinned desc, last_activity_at desc);
create index if not exists forum_threads_recent_idx on public.forum_threads (last_activity_at desc);
create index if not exists forum_threads_author_idx on public.forum_threads (author_id, created_at desc);

create table if not exists public.forum_replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.forum_threads(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 3000),
  image_url text,
  created_at timestamptz not null default now()
);
create index if not exists forum_replies_thread_idx on public.forum_replies (thread_id, created_at);
create index if not exists forum_replies_author_idx on public.forum_replies (author_id, created_at desc);

alter table public.forum_threads enable row level security;
alter table public.forum_replies enable row level security;
drop policy if exists "forum threads readable by everyone" on public.forum_threads;
create policy "forum threads readable by everyone" on public.forum_threads for select using (true);
drop policy if exists "forum replies readable by everyone" on public.forum_replies;
create policy "forum replies readable by everyone" on public.forum_replies for select using (true);

-- อ่านได้อย่างเดียว เขียนผ่านฟังก์ชันด้านล่างเท่านั้น
revoke all on public.forum_threads from anon, authenticated;
revoke all on public.forum_replies from anon, authenticated;
grant select on public.forum_threads to anon, authenticated;
grant select on public.forum_replies to anon, authenticated;

-- ---------- ตัวช่วย ----------

create or replace function public.forum_is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator'));
$$;

-- รับเฉพาะรูปที่อัปโหลดผ่าน /api/upload ของคนนั้นเอง (กันฝังรูปจากเว็บอื่นที่ใช้แอบเก็บข้อมูลคนเปิด)
create or replace function public.forum_image_ok(p_url text)
returns boolean language sql stable as $$
  select p_url ~ ('^https://img\.liangduang\.com/forum-images/' || coalesce(auth.uid()::text, 'x') || '/[A-Za-z0-9._-]+$');
$$;

-- ---------- ตั้งกระทู้ ----------

create or replace function public.forum_create_thread(p_room text, p_kind text, p_title text, p_body text, p_image_urls text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid; u text;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'ไม่พบโปรไฟล์'; end if;
  if p_room not in ('rhino', 'stag', 'flower') then raise exception 'ไม่พบห้องนี้'; end if;
  if p_kind not in ('share', 'tip', 'question') then raise exception 'ประเภทกระทู้ไม่ถูกต้อง'; end if;
  p_title := trim(coalesce(p_title, ''));
  p_body := trim(coalesce(p_body, ''));
  p_image_urls := coalesce(p_image_urls, '{}');
  if char_length(p_title) < 5 then raise exception 'หัวข้อสั้นไป (อย่างน้อย 5 ตัวอักษร)'; end if;
  if char_length(p_title) > 120 then raise exception 'หัวข้อยาวเกิน 120 ตัวอักษร'; end if;
  if char_length(p_body) < 10 then raise exception 'เขียนรายละเอียดอีกนิดครับ (อย่างน้อย 10 ตัวอักษร)'; end if;
  if char_length(p_body) > 5000 then raise exception 'เนื้อหายาวเกิน 5000 ตัวอักษร'; end if;
  if coalesce(array_length(p_image_urls, 1), 0) > 4 then raise exception 'แนบรูปได้ไม่เกิน 4 รูป'; end if;
  foreach u in array p_image_urls loop
    if not public.forum_image_ok(u) then raise exception 'ลิงก์รูปไม่ถูกต้อง'; end if;
  end loop;
  if (select count(*) from public.forum_threads where author_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'ตั้งกระทู้ได้ไม่เกิน 5 กระทู้ต่อชั่วโมง ลองใหม่ภายหลังครับ';
  end if;
  insert into public.forum_threads (room, kind, author_id, title, body, image_urls)
  values (p_room, p_kind, auth.uid(), p_title, p_body, p_image_urls)
  returning id into new_id;
  return new_id;
end; $$;

-- เจ้าของแก้หัวข้อ เนื้อหา และประเภทได้ (รูปแก้ไม่ได้ ลบแล้วตั้งใหม่)
create or replace function public.forum_edit_thread(p_id uuid, p_kind text, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.forum_threads where id = p_id and author_id = auth.uid()) then
    raise exception 'แก้ได้เฉพาะกระทู้ของคุณเอง';
  end if;
  if p_kind not in ('share', 'tip', 'question') then raise exception 'ประเภทกระทู้ไม่ถูกต้อง'; end if;
  p_title := trim(coalesce(p_title, ''));
  p_body := trim(coalesce(p_body, ''));
  if char_length(p_title) not between 5 and 120 then raise exception 'หัวข้อต้องยาว 5–120 ตัวอักษร'; end if;
  if char_length(p_body) not between 10 and 5000 then raise exception 'เนื้อหาต้องยาว 10–5000 ตัวอักษร'; end if;
  update public.forum_threads set kind = p_kind, title = p_title, body = p_body, edited_at = now() where id = p_id;
end; $$;

create or replace function public.forum_delete_thread(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.forum_threads where id = p_id and (author_id = auth.uid() or public.forum_is_staff());
  if not found then raise exception 'ลบได้เฉพาะกระทู้ของคุณเอง'; end if;
end; $$;

-- ---------- ตอบกระทู้ ----------

create or replace function public.forum_reply(p_thread uuid, p_body text, p_image_url text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid; t public.forum_threads;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'ไม่พบโปรไฟล์'; end if;
  select * into t from public.forum_threads where id = p_thread for update;
  if not found then raise exception 'ไม่พบกระทู้นี้ อาจถูกลบไปแล้ว'; end if;
  if t.locked and not public.forum_is_staff() then raise exception 'กระทู้นี้ถูกล็อก ตอบเพิ่มไม่ได้'; end if;
  p_body := trim(coalesce(p_body, ''));
  if char_length(p_body) < 1 then raise exception 'พิมพ์ข้อความก่อนส่งครับ'; end if;
  if char_length(p_body) > 3000 then raise exception 'ข้อความยาวเกิน 3000 ตัวอักษร'; end if;
  if p_image_url is not null and not public.forum_image_ok(p_image_url) then raise exception 'ลิงก์รูปไม่ถูกต้อง'; end if;
  if (select count(*) from public.forum_replies where author_id = auth.uid() and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'ตอบได้ไม่เกิน 40 ครั้งต่อชั่วโมง พักสักครู่แล้วลองใหม่ครับ';
  end if;
  if t.reply_count >= 1000 then raise exception 'กระทู้นี้มีคำตอบครบ 1000 แล้ว ตั้งกระทู้ใหม่ได้เลยครับ'; end if;
  insert into public.forum_replies (thread_id, author_id, body, image_url)
  values (p_thread, auth.uid(), p_body, p_image_url)
  returning id into new_id;
  update public.forum_threads set reply_count = reply_count + 1, last_activity_at = now() where id = p_thread;
  return new_id;
end; $$;

create or replace function public.forum_delete_reply(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  delete from public.forum_replies where id = p_id and (author_id = auth.uid() or public.forum_is_staff())
  returning thread_id into tid;
  if tid is null then raise exception 'ลบได้เฉพาะข้อความของคุณเอง'; end if;
  update public.forum_threads set reply_count = greatest(reply_count - 1, 0) where id = tid;
end; $$;

-- ---------- สถานะกระทู้ ----------

-- เจ้าของกระทู้ถาม (หรือผู้ดูแล) กดว่า "แก้ปัญหาได้แล้ว"
create or replace function public.forum_set_solved(p_id uuid, p_solved boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.forum_threads set solved = coalesce(p_solved, false)
  where id = p_id and kind = 'question' and (author_id = auth.uid() or public.forum_is_staff());
  if not found then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
end; $$;

-- ผู้ดูแล: ปักหมุด / ล็อกกระทู้
create or replace function public.forum_moderate(p_id uuid, p_pinned boolean, p_locked boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  update public.forum_threads set pinned = coalesce(p_pinned, pinned), locked = coalesce(p_locked, locked) where id = p_id;
end; $$;

-- ---------- สรุปแต่ละห้อง (3 แถว) ----------
create or replace function public.forum_room_stats()
returns table (room text, threads bigint, last_activity_at timestamptz)
language sql stable security definer set search_path = public as $$
  select room, count(*), max(last_activity_at) from public.forum_threads group by room;
$$;

revoke all on function public.forum_is_staff() from public, anon;
revoke all on function public.forum_create_thread(text, text, text, text, text[]) from public, anon;
revoke all on function public.forum_edit_thread(uuid, text, text, text) from public, anon;
revoke all on function public.forum_delete_thread(uuid) from public, anon;
revoke all on function public.forum_reply(uuid, text, text) from public, anon;
revoke all on function public.forum_delete_reply(uuid) from public, anon;
revoke all on function public.forum_set_solved(uuid, boolean) from public, anon;
revoke all on function public.forum_moderate(uuid, boolean, boolean) from public, anon;
grant execute on function public.forum_is_staff() to authenticated;
grant execute on function public.forum_create_thread(text, text, text, text, text[]) to authenticated;
grant execute on function public.forum_edit_thread(uuid, text, text, text) to authenticated;
grant execute on function public.forum_delete_thread(uuid) to authenticated;
grant execute on function public.forum_reply(uuid, text, text) to authenticated;
grant execute on function public.forum_delete_reply(uuid) to authenticated;
grant execute on function public.forum_set_solved(uuid, boolean) to authenticated;
grant execute on function public.forum_moderate(uuid, boolean, boolean) to authenticated;
grant execute on function public.forum_room_stats() to anon, authenticated;
