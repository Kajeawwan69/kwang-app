-- เพิ่มระยะเวลาประมูลแบบสั้น 1 ชม. / 3 ชม. / 12 ชม. (เดิมขั้นต่ำ 1 วัน)
-- รันใน Supabase SQL Editor หลังจาก bid_limit.sql (รันซ้ำได้)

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
  if p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 168 then
    raise exception 'ระยะเวลาประมูลต้องอยู่ระหว่าง 1 ชั่วโมง ถึง 7 วัน';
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
