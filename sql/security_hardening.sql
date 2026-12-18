-- ปิดช่องโหว่ที่เจอจากการตรวจความปลอดภัย (ธ.ค. 2026)
-- รันใน Supabase SQL Editor หลังจาก sql/auctions.sql และ sql/twb_phone.sql
-- รันซ้ำได้ ไม่ลบข้อมูลเดิม

-- ---------- 1. ฟีเจอร์ที่ถอดออกแล้ว: ปิดการเขียน ----------
-- ฟีด/คอมเมนต์/ไลค์ ไม่มีหน้าเว็บแล้ว แต่ตารางยังเปิดให้เขียนผ่าน API ได้ (สแปมได้)
revoke insert, update, delete on public.posts, public.post_likes, public.post_comments from anon, authenticated;
drop policy if exists "authenticated users can upload post images" on storage.objects;

-- สถิติด้วง: เดิมให้ "ใครก็ได้" (ไม่ต้องล็อกอิน) ส่งข้อมูลเข้ามาได้ และไม่มีหน้าเว็บใช้แล้ว
do $$ begin
  if to_regclass('public.beetle_stats') is not null then
    execute 'revoke insert, update, delete on public.beetle_stats from anon, authenticated';
    execute 'drop policy if exists "anyone can submit beetle stats" on public.beetle_stats';
  end if;
end $$;

-- ---------- 2. โปรไฟล์: จำกัดความยาว และลิงก์ต้องเป็น https ----------
-- กันคนใส่ลิงก์ javascript: แล้วหลอกให้คนอื่นกด (NOT VALID = ไม่ตรวจข้อมูลเก่า ตรวจเฉพาะที่แก้ใหม่)
alter table public.profiles drop constraint if exists profiles_safe_fields;
alter table public.profiles add constraint profiles_safe_fields check (
  coalesce(char_length(page_name), 0) <= 80
  and coalesce(char_length(line_id), 0) <= 60
  and coalesce(char_length(bio), 0) <= 500
  and coalesce(char_length(province), 0) <= 60
  and coalesce(char_length(display_name), 0) <= 60
  and (facebook_url is null or facebook_url = '' or (facebook_url ~* '^https://' and char_length(facebook_url) <= 200))
  and (avatar_url is null or avatar_url = '' or avatar_url ~* '^https://')
) not valid;

-- ---------- 3. รีวิวผู้ขาย ----------
alter table public.seller_reviews drop constraint if exists seller_reviews_comment_len;
alter table public.seller_reviews add constraint seller_reviews_comment_len
  check (char_length(comment) <= 1000) not valid;

-- ห้ามรีวิวรหัส TWB ของตัวเอง (ตอนนี้บัญชีผูกรหัสได้แล้ว จึงเช็คได้)
drop policy if exists "logged-in members can add a review" on public.seller_reviews;
create policy "logged-in members can add a review" on public.seller_reviews for insert to authenticated
with check (
  auth.uid() = rater_id
  and not exists (select 1 from public.profiles where id = auth.uid() and twb_code = seller_code)
);
drop policy if exists "members can edit their own review" on public.seller_reviews;
create policy "members can edit their own review" on public.seller_reviews for update to authenticated
using (auth.uid() = rater_id)
with check (
  auth.uid() = rater_id
  and not exists (select 1 from public.profiles where id = auth.uid() and twb_code = seller_code)
);

-- ---------- 4. ประมูล: รูปต้องมาจากที่เก็บรูปของเว็บ และจำกัดราคาบิด ----------
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; new_id uuid; v_prefix text;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้'; end if;
  if p_duration_hours is null or p_duration_hours < 24 or p_duration_hours > 168 then
    raise exception 'ระยะเวลาประมูลต้องอยู่ระหว่าง 1-7 วัน';
  end if;
  if p_start_price is null or p_start_price <= 0 or p_start_price > 10000000 then raise exception 'ราคาเริ่มต้องอยู่ระหว่าง 1 - 10,000,000 บาท'; end if;
  if p_min_increment is null or p_min_increment <= 0 or p_min_increment > 1000000 then raise exception 'ขั้นบิดไม่ถูกต้อง'; end if;
  -- รูปต้องเป็นไฟล์ที่ผู้ขายอัปโหลดเองในโฟลเดอร์ของตัวเอง
  v_prefix := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/auction-images/' || me.id::text || '/';
  if p_image_url is not null and p_image_url <> ''
     and (left(p_image_url, char_length(v_prefix)) <> v_prefix or p_image_url ~ '[?#]|\.\.') then
    raise exception 'ลิงก์รูปไม่ถูกต้อง';
  end if;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url,
                               start_price, min_increment, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), coalesce(p_category, 'อื่นๆ'), coalesce(trim(p_description), ''),
          nullif(p_image_url, ''), p_start_price, p_min_increment, p_start_price,
          now() + make_interval(hours => p_duration_hours))
  returning id into new_id;
  return new_id;
end; $$;

create or replace function public.place_bid(p_auction_id uuid, p_amount integer)
returns public.auctions language plpgsql security definer set search_path = public as $$
declare a public.auctions; me public.profiles; min_ok integer;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if coalesce(trim(me.page_name), '') = '' or coalesce(trim(me.facebook_url), '') = '' then
    raise exception 'กรอกชื่อเพจและลิงก์ Facebook ในโปรไฟล์ให้ครบก่อนบิด';
  end if;

  select * into a from public.auctions where id = p_auction_id for update;
  if a.id is null then raise exception 'ไม่พบรายการประมูลนี้'; end if;
  if a.cancelled then raise exception 'รายการนี้ถูกยกเลิกแล้ว'; end if;
  if now() >= a.ends_at then raise exception 'ประมูลรายการนี้ปิดแล้ว'; end if;
  if a.seller_id = me.id then raise exception 'บิดรายการของตัวเองไม่ได้'; end if;
  if a.leader_id = me.id then raise exception 'คุณเป็นผู้นำอยู่แล้ว'; end if;

  min_ok := case when a.bid_count = 0 then a.start_price else a.current_price + a.min_increment end;
  if p_amount is null or p_amount < min_ok then
    raise exception 'ต้องบิดอย่างน้อย % บาท', min_ok;
  end if;
  -- กันกดเลขผิด/ป่วน: บิดได้ไม่เกิน 10 เท่าของราคาขั้นต่ำ (และไม่เกิน 10 ล้าน)
  if p_amount > least(10000000::bigint, greatest(min_ok::bigint * 10, min_ok::bigint + 10000)) then
    raise exception 'ราคาบิดสูงผิดปกติ กรุณาตรวจตัวเลขอีกครั้ง';
  end if;

  insert into public.auction_bids (auction_id, bidder_id, amount) values (a.id, me.id, p_amount);

  update public.auctions
     set current_price = p_amount,
         bid_count = bid_count + 1,
         leader_id = me.id,
         ends_at = greatest(ends_at, now() + interval '5 minutes')
   where id = a.id
  returning * into a;
  return a;
end; $$;

-- ---------- 5. ที่เก็บรูป: จำกัดขนาดและชนิดไฟล์ ----------
-- (กันอัปไฟล์ใหญ่จนโควตาเต็ม และกันไฟล์ HTML/SVG ที่ฝังสคริปต์ได้)
update storage.buckets
   set file_size_limit = 2097152,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id in ('auction-images', 'avatars');

-- ---------- 6. view ให้เคารพ RLS ของตารางจริง ----------
alter view if exists public.profile_ranks set (security_invoker = true);
alter view if exists public.seller_rating_summary set (security_invoker = true);
