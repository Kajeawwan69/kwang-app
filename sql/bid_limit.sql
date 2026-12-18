-- เพดานบิดต่อครั้ง: ผู้ขายตั้งได้ตอนลงประมูล (ค่าเริ่มต้น 100 บาท)
-- บิดแต่ละครั้งต้องไม่เกิน ราคาตอนนี้ + เพดาน (ถ้ายังไม่มีคนบิด นับจากราคาเริ่ม)
-- รันใน Supabase SQL Editor หลังจาก security_hardening.sql (รันซ้ำได้)

alter table public.auctions add column if not exists max_raise integer not null default 100;
alter table public.auctions drop constraint if exists auctions_max_raise_ok;
alter table public.auctions add constraint auctions_max_raise_ok
  check (max_raise >= min_increment and max_raise <= 1000000) not valid;
-- รายการเก่าที่ขั้นบิดเกิน 100 ให้เพดานเท่ากับขั้นบิด จะได้ยังบิดได้
update public.auctions set max_raise = greatest(max_raise, min_increment) where max_raise < min_increment;

drop function if exists public.create_auction(text, text, text, text, integer, integer, integer);
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer,
  p_max_raise integer default 100)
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
  p_max_raise := coalesce(p_max_raise, 100);
  if p_max_raise < p_min_increment then raise exception 'บิดสูงสุดต่อครั้งต้องไม่น้อยกว่าขั้นบิดขั้นต่ำ'; end if;
  if p_max_raise > 1000000 then raise exception 'บิดสูงสุดต่อครั้งมากเกินไป'; end if;
  v_prefix := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/auction-images/' || me.id::text || '/';
  if p_image_url is not null and p_image_url <> ''
     and (left(p_image_url, char_length(v_prefix)) <> v_prefix or p_image_url ~ '[?#]|\.\.') then
    raise exception 'ลิงก์รูปไม่ถูกต้อง';
  end if;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url,
                               start_price, min_increment, max_raise, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), coalesce(p_category, 'อื่นๆ'), coalesce(trim(p_description), ''),
          nullif(p_image_url, ''), p_start_price, p_min_increment, p_max_raise, p_start_price,
          now() + make_interval(hours => p_duration_hours))
  returning id into new_id;
  return new_id;
end; $$;
grant execute on function public.create_auction(text, text, text, text, integer, integer, integer, integer) to authenticated;

create or replace function public.place_bid(p_auction_id uuid, p_amount integer)
returns public.auctions language plpgsql security definer set search_path = public as $$
declare a public.auctions; me public.profiles; min_ok integer; max_ok bigint;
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
  max_ok := (case when a.bid_count = 0 then a.start_price else a.current_price end)::bigint
            + greatest(coalesce(a.max_raise, 100), a.min_increment);
  if p_amount is null or p_amount < min_ok then
    raise exception 'ต้องบิดอย่างน้อย % บาท', min_ok;
  end if;
  if p_amount > max_ok then
    raise exception 'บิดได้ครั้งละไม่เกิน % บาท (สูงสุด % บาท)', greatest(coalesce(a.max_raise, 100), a.min_increment), max_ok;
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
