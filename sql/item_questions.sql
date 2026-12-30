-- ถาม-ตอบใต้ประมูลและโพสต์ขาย (ทุกคนเห็นทั้งคำถามและคำตอบ)
-- รันใน Supabase SQL Editor หลังจาก buy_now.sql, listings.sql และ account_suspension.sql (รันซ้ำได้ ไม่แก้ข้อมูลเดิม)
--
-- กติกา: ถามได้เมื่อล็อกอินและรายการยังเปิดอยู่ · ตอบได้เฉพาะผู้ขายของรายการนั้น (หลังปิดประมูลก็ยังตอบได้)
--        ผู้ถามลบคำถามที่ยังไม่มีคำตอบได้ · ทีมงานลบได้ทุกคำถาม · ผู้ขายลบไม่ได้ กันลบคำถามที่ไม่อยากให้คนอื่นเห็น

create table if not exists public.item_questions (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid references public.auctions(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  asker_id uuid not null references public.profiles(id) on delete cascade,
  question text not null check (char_length(question) between 2 and 500),
  created_at timestamptz not null default now(),
  answer text check (char_length(answer) between 1 and 1000),
  answered_at timestamptz,
  answer_edited_at timestamptz,
  constraint item_questions_one_item check (num_nonnulls(auction_id, listing_id) = 1)
);
create index if not exists item_questions_auction_idx on public.item_questions (auction_id, created_at desc) where auction_id is not null;
create index if not exists item_questions_listing_idx on public.item_questions (listing_id, created_at desc) where listing_id is not null;
create index if not exists item_questions_asker_idx on public.item_questions (asker_id, created_at desc);
create index if not exists item_questions_waiting_idx on public.item_questions (seller_id, created_at desc) where answer is null;

alter table public.item_questions enable row level security;
-- โพสต์ขายที่ถูกซ่อน (ลบแล้ว / ผู้ขายถูกระงับ) คำถามก็ถูกซ่อนตาม เพราะ exists นี้ผ่าน RLS ของ listings
drop policy if exists "questions readable with their item" on public.item_questions;
create policy "questions readable with their item" on public.item_questions for select
  using (auction_id is not null or exists (select 1 from public.listings l where l.id = listing_id));
revoke all on public.item_questions from anon, authenticated;
grant select on public.item_questions to anon, authenticated;

-- บัญชีที่ถูกระงับ ถามหรือตอบไม่ได้
drop trigger if exists block_suspended_insert on public.item_questions;
create trigger block_suspended_insert before insert on public.item_questions
  for each row execute function public.block_suspended();
drop trigger if exists block_suspended_update on public.item_questions;
create trigger block_suspended_update before update of question, answer on public.item_questions
  for each row execute function public.block_suspended();

create or replace function public.ask_question(p_kind text, p_item uuid, p_question text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_seller uuid; v_open boolean; new_id uuid;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  -- ล็อกแถวโปรไฟล์ไว้ กันกดรัวพร้อมกันจนเกินจำนวนที่จำกัด
  perform 1 from public.profiles where id = auth.uid() for update;
  if not found then raise exception 'ไม่พบโปรไฟล์'; end if;
  if p_kind = 'auction' then
    select seller_id, not cancelled and ends_at > now()
           and not (buy_now_price is not null and bid_count > 0 and current_price >= buy_now_price)
      into v_seller, v_open from public.auctions where id = p_item;
  elsif p_kind = 'listing' then
    select seller_id, status in ('active', 'reserved') into v_seller, v_open
      from public.listings where id = p_item and public.listing_visible(seller_id, status);
  end if;
  if v_seller is null then raise exception 'ไม่พบรายการนี้ อาจถูกลบไปแล้ว'; end if;
  if not v_open then raise exception 'รายการนี้ปิดแล้ว ถามเพิ่มไม่ได้'; end if;
  if v_seller = auth.uid() then raise exception 'ถามในรายการของตัวเองไม่ได้'; end if;
  p_question := btrim(coalesce(p_question, ''), E' \t\r\n');
  if char_length(p_question) < 2 then raise exception 'พิมพ์คำถามก่อนส่งครับ'; end if;
  if char_length(p_question) > 500 then raise exception 'คำถามยาวเกิน 500 ตัวอักษร'; end if;
  if (select count(*) from public.item_questions where asker_id = auth.uid() and answer is null
        and (auction_id = p_item or listing_id = p_item)) >= 3 then
    raise exception 'คุณมี 3 คำถามที่รอคำตอบในรายการนี้แล้ว รอผู้ขายตอบก่อนครับ';
  end if;
  if (select count(*) from public.item_questions where asker_id = auth.uid() and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'ถามได้ไม่เกิน 20 คำถามต่อชั่วโมง พักสักครู่แล้วลองใหม่ครับ';
  end if;
  insert into public.item_questions (auction_id, listing_id, seller_id, asker_id, question)
  values (case when p_kind = 'auction' then p_item end, case when p_kind = 'listing' then p_item end, v_seller, auth.uid(), p_question)
  returning id into new_id;
  return new_id;
end; $$;

-- ตอบครั้งแรก หรือแก้คำตอบเดิม (แก้แล้วหน้าเว็บแสดงว่า "แก้ไขแล้ว")
create or replace function public.answer_question(p_id uuid, p_answer text)
returns void language plpgsql security definer set search_path = public as $$
begin
  p_answer := btrim(coalesce(p_answer, ''), E' \t\r\n');
  if p_answer = '' then raise exception 'พิมพ์คำตอบก่อนครับ'; end if;
  if char_length(p_answer) > 1000 then raise exception 'คำตอบยาวเกิน 1000 ตัวอักษร'; end if;
  update public.item_questions
     set answer = p_answer, answered_at = coalesce(answered_at, now()),
         answer_edited_at = case when answer is not null and answer <> p_answer then now() else answer_edited_at end
   where id = p_id and seller_id = auth.uid();
  if not found then raise exception 'ตอบได้เฉพาะผู้ขายของรายการนี้ หรือคำถามอาจถูกลบไปแล้ว'; end if;
end; $$;

create or replace function public.delete_question(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.item_questions
   where id = p_id and ((asker_id = auth.uid() and answer is null) or public.forum_is_staff());
  if not found then raise exception 'ลบได้เฉพาะคำถามของคุณที่ยังไม่มีคำตอบ'; end if;
end; $$;

revoke all on function public.ask_question(text, uuid, text), public.answer_question(uuid, text),
  public.delete_question(uuid) from public, anon;
grant execute on function public.ask_question(text, uuid, text), public.answer_question(uuid, text),
  public.delete_question(uuid) to authenticated;
