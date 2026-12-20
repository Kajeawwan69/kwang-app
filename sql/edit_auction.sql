-- 1) ผู้ขายแก้ชื่อ หมวด และรายละเอียดของรายการประมูลได้ ก่อนจะมีบิดแรก
-- 2) ตอนลงประมูล เลือกวันเวลาปิดเองได้ (1 ชั่วโมง - 7 วัน)
-- รันหลัง auction_photos_categories.sql
-- รันใน Supabase SQL Editor (รันซ้ำได้)

create or replace function public.update_auction(
  p_auction_id uuid, p_title text, p_category text, p_description text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.auctions;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  select * into a from public.auctions where id = p_auction_id for update;
  if a.id is null then raise exception 'ไม่พบรายการนี้'; end if;
  if a.seller_id <> auth.uid() then raise exception 'แก้ได้เฉพาะรายการของตัวเอง'; end if;
  if a.cancelled then raise exception 'รายการนี้ถูกยกเลิกแล้ว'; end if;
  if a.ends_at <= now() then raise exception 'ปิดประมูลแล้ว แก้ไขไม่ได้'; end if;
  if a.bid_count > 0 then raise exception 'มีคนบิดแล้ว แก้ไขรายละเอียดไม่ได้'; end if;
  p_title := trim(coalesce(p_title, ''));
  if char_length(p_title) < 3 or char_length(p_title) > 80 then raise exception 'ชื่อรายการต้องยาว 3-80 ตัวอักษร'; end if;
  if p_category not in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ') then raise exception 'หมวดไม่ถูกต้อง'; end if;
  p_description := trim(coalesce(p_description, ''));
  if char_length(p_description) > 1000 then raise exception 'รายละเอียดยาวเกิน 1000 ตัวอักษร'; end if;
  update public.auctions set title = p_title, category = p_category, description = p_description
   where id = p_auction_id;
end; $$;
revoke all on function public.update_auction(uuid, text, text, text) from public, anon;
grant execute on function public.update_auction(uuid, text, text, text) to authenticated;

-- ===== 2) เลือกเวลาปิดเอง =====
drop function if exists public.create_auction(text, text, text, text, integer, integer, integer, integer, text[]);
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer,
  p_max_raise integer default 100, p_image_urls text[] default null, p_ends_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; new_id uuid; v_prefix text; v_prefix_r2 text; u text;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้'; end if;
  -- เลือกเวลาปิดเองได้ (p_ends_at) หรือใช้ระยะเวลาจาก dropdown (p_duration_hours)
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
  -- หน้าเว็บรุ่นเก่ายังส่งหมวดเดิมมาได้ ช่วงที่กำลังอัปเดต
  p_category := case
    when p_category in ('ด้วงกว่าง', 'ด้วงคีม', 'ด้วงดอกไม้') then 'ตัวเต็มวัย'
    when p_category = 'หนอน/ไข่' then 'ตัวอ่อน'
    else coalesce(p_category, 'อื่นๆ') end;
  if p_category not in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ') then raise exception 'หมวดไม่ถูกต้อง'; end if;
  p_image_urls := coalesce(p_image_urls, '{}');
  if cardinality(p_image_urls) > 5 then raise exception 'ลงรูปได้สูงสุด 5 รูป'; end if;
  -- รูปอยู่ได้ 2 ที่: Supabase Storage (รูปเดิม) หรือ Cloudflare R2 (img.liangduang.com) และต้องอยู่ในโฟลเดอร์ของคนลงเท่านั้น
  v_prefix := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/auction-images/' || me.id::text || '/';
  v_prefix_r2 := 'https://img.liangduang.com/auction-images/' || me.id::text || '/';
  foreach u in array (p_image_urls || coalesce(nullif(p_image_url, ''), v_prefix || 'x')) loop
    if u is null or u ~ '[?#]|\.\.'
       or (left(u, char_length(v_prefix)) <> v_prefix and left(u, char_length(v_prefix_r2)) <> v_prefix_r2) then
      raise exception 'ลิงก์รูปไม่ถูกต้อง';
    end if;
  end loop;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url, image_urls,
                               start_price, min_increment, max_raise, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), p_category, coalesce(trim(p_description), ''),
          nullif(p_image_url, ''), p_image_urls, p_start_price, p_min_increment, p_max_raise, p_start_price,
          coalesce(p_ends_at, now() + make_interval(hours => p_duration_hours)))
  returning id into new_id;
  return new_id;
end; $$;
grant execute on function public.create_auction(text, text, text, text, integer, integer, integer, integer, text[], timestamptz) to authenticated;
