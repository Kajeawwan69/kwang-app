-- ย้ายรูปเดิม (รูปประมูล + รูปโปรไฟล์) จาก Supabase Storage ไป Cloudflare R2 เพื่อลด Cached Egress ของ Supabase
-- ไฟล์นี้สร้างฟังก์ชัน 2 ตัวที่ /api/migrate-images (functions/api/migrate-images.js) เรียกใช้ ใช้ได้เฉพาะแอดมิน
-- รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้) แล้วกดปุ่ม "ย้ายรูปไป R2" ในการ์ดการใช้งานระบบ หน้าโปรไฟล์แอดมิน

-- รายการลิงก์รูปทั้งหมดที่ยังชี้ไป Supabase Storage (ไม่ซ้ำกัน)
create or replace function public.admin_storage_image_urls()
returns text[] language plpgsql stable security definer set search_path = public as $$
declare v_prefix constant text := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/';
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'เฉพาะแอดมินเท่านั้น';
  end if;
  return coalesce((
    select array_agg(distinct u order by u) from (
      select image_url as u from public.auctions
      union all select unnest(image_urls) from public.auctions
      union all select avatar_url from public.profiles
    ) x
    where left(u, char_length(v_prefix)) = v_prefix
  ), '{}');
end; $$;
revoke all on function public.admin_storage_image_urls() from public, anon;
grant execute on function public.admin_storage_image_urls() to authenticated;

-- เปลี่ยนลิงก์รูปในฐานข้อมูล จากลิงก์ Supabase เดิม (p_old) เป็นลิงก์ R2 (p_new) ทีละคู่ คืนจำนวนแถวที่เปลี่ยน
-- เรียกหลังคัดลอกไฟล์ไป R2 สำเร็จแล้วเท่านั้น ไฟล์เดิมบน Supabase ยังอยู่ ลิงก์เก่ายังเปิดได้
create or replace function public.admin_swap_image_urls(p_old text[], p_new text[])
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_prefix constant text := 'https://qkfdrvvlooojupvjjftm.supabase.co/storage/v1/object/public/';
  v_r2 constant text := 'https://img.liangduang.com/';
  n integer := 0; c integer; i integer;
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'เฉพาะแอดมินเท่านั้น';
  end if;
  if coalesce(cardinality(p_old), 0) <> coalesce(cardinality(p_new), 0) then raise exception 'จำนวนลิงก์ไม่ตรงกัน'; end if;
  for i in 1 .. coalesce(cardinality(p_old), 0) loop
    -- ลิงก์ใหม่ต้องเป็นไฟล์เดียวกันบน R2 (ตำแหน่งเดิม ไม่รวม ?t=...)
    if left(p_old[i], char_length(v_prefix)) <> v_prefix
       or p_new[i] <> v_r2 || split_part(substr(p_old[i], char_length(v_prefix) + 1), '?', 1)
       or p_new[i] ~ '[?#]|\.\.' then
      raise exception 'ลิงก์ไม่ถูกต้อง: %', p_old[i];
    end if;
    update public.auctions set image_url = p_new[i] where image_url = p_old[i];
    get diagnostics c = row_count; n := n + c;
    update public.auctions set image_urls = array_replace(image_urls, p_old[i], p_new[i]) where p_old[i] = any(image_urls);
    get diagnostics c = row_count; n := n + c;
    update public.profiles set avatar_url = p_new[i] where avatar_url = p_old[i];
    get diagnostics c = row_count; n := n + c;
  end loop;
  return n;
end; $$;
revoke all on function public.admin_swap_image_urls(text[], text[]) from public, anon;
grant execute on function public.admin_swap_image_urls(text[], text[]) to authenticated;
