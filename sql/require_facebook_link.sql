-- บิดได้เฉพาะคนที่ใส่ลิงก์ Facebook จริงในโปรไฟล์ (เดิมตรวจแค่ว่าไม่ว่าง)
-- ตรวจได้แค่รูปแบบลิงก์ ไม่ได้ยืนยันว่าเพจมีอยู่จริงหรือเป็นของคนนั้น
-- รันใน Supabase SQL Editor หลังจาก bid_limit.sql (รันซ้ำได้)
-- ถ้าแก้รูปแบบลิงก์ ต้องแก้ FB_URL ใน js/community.js ให้ตรงกัน

create or replace function public.is_facebook_url(u text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(trim(u) ~* '^https://((www|m|web|mbasic|touch|[a-z]{2}-[a-z]{2})\.)?(facebook\.com|fb\.com|fb\.me)/(?!(home\.php|login(\.php)?|marketplace|watch|profile\.php(?!\?(.*&)?id=[0-9]))([/?#]|$))[a-z0-9%]', false);
$$;

create or replace function public.place_bid(p_auction_id uuid, p_amount integer)
returns public.auctions language plpgsql security definer set search_path = public as $$
declare a public.auctions; me public.profiles; min_ok integer; max_ok bigint;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if coalesce(trim(me.page_name), '') = '' or coalesce(trim(me.facebook_url), '') = '' then
    raise exception 'กรอกชื่อเพจและลิงก์ Facebook ในโปรไฟล์ให้ครบก่อนบิด';
  end if;
  if not public.is_facebook_url(me.facebook_url) then
    raise exception 'ลิงก์ Facebook ในโปรไฟล์ไม่ถูกต้อง แก้เป็นลิงก์เพจหรือโปรไฟล์ Facebook ของคุณก่อนบิด';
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
