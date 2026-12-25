-- ระบบปิดด่วน: ผู้ขายตั้งราคาปิดด่วนตอนลงประมูลได้ (ไม่บังคับ)
-- ใครบิดที่ราคานั้น (ปุ่ม "ปิดด่วน" หรือบิดปกติจนถึงราคา) ชนะและประมูลปิดทันที
-- รันซ้ำได้ ไม่แตะรายการเดิม (รายการเดิมไม่มีราคาปิดด่วน ใช้งานเหมือนเดิมทุกอย่าง)
begin;

alter table public.auctions add column if not exists buy_now_price integer;
alter table public.auctions drop constraint if exists auctions_buy_now_ok;
alter table public.auctions add constraint auctions_buy_now_ok
  check (buy_now_price is null or (buy_now_price >= start_price + min_increment and buy_now_price <= 10000000));

-- ลบตัวเก่าก่อน ไม่งั้นมีสองฟังก์ชันชื่อเดียวกัน แล้วหน้าเว็บที่ยังไม่รีเฟรชจะเรียกไม่ได้
drop function if exists public.create_auction(text, text, text, text, integer, integer, integer, integer, text[], timestamptz);
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer,
  p_max_raise integer default 100, p_image_urls text[] default null,
  p_ends_at timestamptz default null, p_buy_now_price integer default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare me public.profiles; new_id uuid; v_prefix text; v_prefix_r2 text; u text;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้'; end if;
  if p_ends_at is not null then
    if p_ends_at < now() + interval '55 minutes' or p_ends_at > now() + interval '7 days 5 minutes' then
      raise exception 'เวลาปิดต้องอยู่ระหว่าง 1 ชั่วโมง ถึง 7 วันจากตอนนี้';
    end if;
  elsif p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 168 then
    raise exception 'ระยะเวลาประมูลต้องอยู่ระหว่าง 1 ชั่วโมง ถึง 7 วัน';
  end if;
  if p_start_price is null or p_start_price <= 0 or p_start_price > 10000000 then raise exception 'ราคาเริ่มต้องอยู่ระหว่าง 1 - 10,000,000 บาท'; end if;
  if p_min_increment is null or p_min_increment <= 0 or p_min_increment > 1000000 then raise exception 'ขั้นบิดไม่ถูกต้อง'; end if;
  p_max_raise := coalesce(p_max_raise, 100);
  if p_max_raise < p_min_increment then raise exception 'บิดสูงสุดต่อครั้งต้องไม่น้อยกว่าขั้นบิดขั้นต่ำ'; end if;
  if p_max_raise > 1000000 then raise exception 'บิดสูงสุดต่อครั้งมากเกินไป'; end if;
  if p_buy_now_price < p_start_price + p_min_increment then
    raise exception 'ราคาปิดด่วนต้องไม่น้อยกว่า % บาท (ราคาเริ่ม + ขั้นบิด)', p_start_price + p_min_increment;
  end if;
  if p_buy_now_price > 10000000 then raise exception 'ราคาปิดด่วนต้องไม่เกิน 10,000,000 บาท'; end if;
  p_category := case
    when p_category in ('ด้วงกว่าง', 'ด้วงคีม', 'ด้วงดอกไม้') then 'ตัวเต็มวัย'
    when p_category = 'หนอน/ไข่' then 'ตัวอ่อน'
    else coalesce(p_category, 'อื่นๆ') end;
  if p_category not in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ') then raise exception 'หมวดไม่ถูกต้อง'; end if;
  p_image_urls := coalesce(p_image_urls, '{}');
  if cardinality(p_image_urls) > 5 then raise exception 'ลงรูปได้สูงสุด 5 รูป'; end if;
  v_prefix := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/auction-images/' || me.id::text || '/';
  v_prefix_r2 := 'https://img.liangduang.com/auction-images/' || me.id::text || '/';
  foreach u in array (p_image_urls || coalesce(nullif(p_image_url, ''), v_prefix || 'x')) loop
    if u is null or u ~ '[?#]|\.\.'
       or (left(u, char_length(v_prefix)) <> v_prefix and left(u, char_length(v_prefix_r2)) <> v_prefix_r2) then
      raise exception 'ลิงก์รูปไม่ถูกต้อง';
    end if;
  end loop;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url, image_urls,
                               start_price, min_increment, max_raise, buy_now_price, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), p_category, coalesce(trim(p_description), ''),
          nullif(p_image_url, ''), p_image_urls, p_start_price, p_min_increment, p_max_raise, p_buy_now_price, p_start_price,
          coalesce(p_ends_at, now() + make_interval(hours => p_duration_hours)))
  returning id into new_id;
  return new_id;
end; $$;
revoke all on function public.create_auction(text, text, text, text, integer, integer, integer, integer, text[], timestamptz, integer) from public, anon;
grant execute on function public.create_auction(text, text, text, text, integer, integer, integer, integer, text[], timestamptz, integer) to authenticated;

create or replace function public.place_bid(p_auction_id uuid, p_amount integer)
returns public.auctions language plpgsql security definer set search_path to 'public' as $$
declare a public.auctions; me public.profiles; min_ok integer; max_ok bigint; v_buy boolean;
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
  -- เช็คราคาด้วย ไม่ใช่แค่เวลา: ถ้าสองคนกดพร้อมกัน now() ของคนที่รอคิวอาจเก่ากว่า ends_at ที่เพิ่งปิด
  if a.bid_count > 0 and a.current_price >= a.buy_now_price then raise exception 'มีคนกดปิดด่วนไปก่อนแล้ว'; end if;
  if now() >= a.ends_at then raise exception 'ประมูลรายการนี้ปิดแล้ว'; end if;
  if a.seller_id = me.id then raise exception 'บิดรายการของตัวเองไม่ได้'; end if;

  v_buy := coalesce(p_amount = a.buy_now_price, false);
  -- ปิดด่วน: ข้ามเพดานบิดต่อครั้งได้ และคนที่นำอยู่ก็กดได้
  if not v_buy then
    if a.leader_id = me.id then raise exception 'คุณเป็นผู้นำอยู่แล้ว'; end if;
    if p_amount > a.buy_now_price then raise exception 'บิดเกินราคาปิดด่วนไม่ได้ (ปิดด่วนที่ % บาท)', a.buy_now_price; end if;
    min_ok := case when a.bid_count = 0 then a.start_price else a.current_price + a.min_increment end;
    min_ok := least(min_ok, a.buy_now_price);  -- least() ข้ามค่า null
    max_ok := (case when a.bid_count = 0 then a.start_price else a.current_price end)::bigint
              + greatest(coalesce(a.max_raise, 100), a.min_increment);
    if p_amount is null or p_amount < min_ok then
      raise exception 'ต้องบิดอย่างน้อย % บาท', min_ok;
    end if;
    if p_amount > max_ok then
      raise exception 'บิดได้ครั้งละไม่เกิน % บาท (สูงสุด % บาท)', greatest(coalesce(a.max_raise, 100), a.min_increment), max_ok;
    end if;
  end if;

  insert into public.auction_bids (auction_id, bidder_id, amount) values (a.id, me.id, p_amount);

  update public.auctions
     set current_price = p_amount,
         bid_count = bid_count + 1,
         leader_id = me.id,
         ends_at = case when v_buy then now() else greatest(ends_at, now() + interval '5 minutes') end
   where id = a.id
  returning * into a;
  return a;
end; $$;

commit;
notify pgrst, 'reload schema';
