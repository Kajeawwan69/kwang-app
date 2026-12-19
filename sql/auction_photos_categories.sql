-- ประมูล: หมวดใหม่ (ตัวเต็มวัย / ตัวอ่อน / อุปกรณ์การเลี้ยง / ของสะสม) + ลงได้สูงสุด 5 รูป
-- image_url  = รูปปกขนาดเล็ก ใช้ในหน้ารวม (ประหยัดแบนด์วิดท์)
-- image_urls = รูปขนาดเต็ม 1-5 รูป ใช้ในหน้ารายละเอียด
-- รันใน Supabase SQL Editor หลังจาก auction_short_duration.sql (รันซ้ำได้)

alter table public.auctions add column if not exists image_urls text[] not null default '{}';
alter table public.auctions drop constraint if exists auctions_image_urls_max5;
alter table public.auctions add constraint auctions_image_urls_max5 check (cardinality(image_urls) <= 5);

-- ย้ายหมวดเดิมเข้าหมวดใหม่
alter table public.auctions drop constraint if exists auctions_category_check;
update public.auctions set category = 'ตัวเต็มวัย' where category in ('ด้วงกว่าง', 'ด้วงคีม', 'ด้วงดอกไม้');
update public.auctions set category = 'ตัวอ่อน' where category = 'หนอน/ไข่';
alter table public.auctions add constraint auctions_category_check
  check (category in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ'));

drop function if exists public.create_auction(text, text, text, text, integer, integer, integer, integer);
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer,
  p_max_raise integer default 100, p_image_urls text[] default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; new_id uuid; v_prefix text; u text;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้'; end if;
  if p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 168 then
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
  v_prefix := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/auction-images/' || me.id::text || '/';
  foreach u in array (p_image_urls || coalesce(nullif(p_image_url, ''), v_prefix || 'x')) loop
    if u is null or left(u, char_length(v_prefix)) <> v_prefix or u ~ '[?#]|\.\.' then
      raise exception 'ลิงก์รูปไม่ถูกต้อง';
    end if;
  end loop;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url, image_urls,
                               start_price, min_increment, max_raise, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), p_category, coalesce(trim(p_description), ''),
          nullif(p_image_url, ''), p_image_urls, p_start_price, p_min_increment, p_max_raise, p_start_price,
          now() + make_interval(hours => p_duration_hours))
  returning id into new_id;
  return new_id;
end; $$;
grant execute on function public.create_auction(text, text, text, text, integer, integer, integer, integer, text[]) to authenticated;
