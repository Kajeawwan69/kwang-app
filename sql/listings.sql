-- แท็บ "ตลาด": สมาชิกที่ผูกรหัส TWB โพสต์ขายแบบตั้งราคาเอง (แยกจากประมูล)
-- รันใน Supabase SQL Editor (รันซ้ำได้) ต้องมี auctions.sql, forum.sql, require_facebook_link.sql และ account_suspension.sql ก่อน
--
-- - ทุกคนอ่านได้ (แชร์ลิงก์ลงกลุ่ม Facebook ได้) เขียนได้ผ่านฟังก์ชันด้านล่างเท่านั้น
-- - ถ้าผู้ขายถูกระงับบัญชี หรือถูกยกเลิกการผูกรหัส TWB โพสต์ขายจะหายจากหน้าเว็บเอง (ปลดระงับ/ผูกใหม่แล้วกลับมา)
-- - รูปเก็บที่ Cloudflare R2 อย่างเดียว ฐานข้อมูลเก็บแค่ลิงก์

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  seller_code text not null,
  title text not null check (char_length(title) between 3 and 80),
  category text not null check (category in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ')),
  beetle text not null check (beetle in ('rhino', 'stag', 'flower', 'other')), -- ด้วงกว่าง / ด้วงคีม / ด้วงดอกไม้ / อื่นๆ (ชุดเดียวกับห้องกระทู้)
  description text not null default '' check (char_length(description) <= 1000),
  price integer not null check (price between 1 and 10000000),
  image_url text,
  image_urls text[] not null default '{}' check (cardinality(image_urls) <= 5),
  status text not null default 'active' check (status in ('active', 'reserved', 'sold', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists listings_status_idx on public.listings (status, created_at desc);
create index if not exists listings_price_idx on public.listings (status, price);
create index if not exists listings_seller_idx on public.listings (seller_id, created_at desc);

-- ใครเห็นโพสต์นี้ได้บ้าง: security definer เพราะคนทั่วไปอ่านตาราง account_suspensions ไม่ได้
create or replace function public.listing_visible(p_seller uuid, p_status text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_status <> 'removed' and (
    p_seller = auth.uid()
    or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'moderator'))
    or (exists (select 1 from public.profiles where id = p_seller and twb_code is not null)
        and not exists (select 1 from public.account_suspensions where user_id = p_seller and lifted_at is null)));
$$;
revoke all on function public.listing_visible(uuid, text) from public;
grant execute on function public.listing_visible(uuid, text) to anon, authenticated;

alter table public.listings enable row level security;
drop policy if exists "listings readable when seller is in good standing" on public.listings;
create policy "listings readable when seller is in good standing" on public.listings
  for select using (public.listing_visible(seller_id, status));
revoke all on public.listings from anon, authenticated;
grant select on public.listings to anon, authenticated;

-- บัญชีที่ถูกระงับ โพสต์ใหม่หรือแก้โพสต์เดิมไม่ได้
drop trigger if exists block_suspended_insert on public.listings;
create trigger block_suspended_insert before insert on public.listings
  for each row execute function public.block_suspended();
drop trigger if exists block_suspended_update on public.listings;
create trigger block_suspended_update before update of title, category, beetle, description, price on public.listings
  for each row execute function public.block_suspended();

-- ---------- โพสต์ขาย ----------
create or replace function public.create_listing(p_title text, p_category text, p_beetle text, p_description text, p_price integer,
  p_image_url text default null, p_image_urls text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; new_id uuid; u text; v_prefix text;
begin
  -- ล็อกแถวโปรไฟล์ไว้ กันกดรัวพร้อมกันจนเกินจำนวนที่จำกัด
  select * into me from public.profiles where id = auth.uid() for update;
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะโพสต์ขายได้'; end if;
  if not public.is_facebook_url(me.facebook_url) and coalesce(trim(me.line_id), '') = '' then
    raise exception 'ใส่ลิงก์ Facebook หรือ Line ID ในโปรไฟล์ก่อนโพสต์ขาย ผู้ซื้อจะได้ติดต่อคุณได้';
  end if;
  p_title := trim(coalesce(p_title, ''));
  p_description := trim(coalesce(p_description, ''));
  p_image_url := nullif(p_image_url, '');
  p_image_urls := coalesce(p_image_urls, '{}');
  if char_length(p_title) not between 3 and 80 then raise exception 'ชื่อรายการต้องยาว 3-80 ตัวอักษร'; end if;
  if p_category is null or p_category not in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ') then raise exception 'หมวดไม่ถูกต้อง'; end if;
  if p_beetle is null or p_beetle not in ('rhino', 'stag', 'flower', 'other') then raise exception 'เลือกชนิดด้วงก่อนครับ'; end if;
  if char_length(p_description) > 1000 then raise exception 'รายละเอียดยาวเกิน 1000 ตัวอักษร'; end if;
  if p_price is null or p_price not between 1 and 10000000 then raise exception 'ราคาขายต้องอยู่ระหว่าง 1 - 10,000,000 บาท'; end if;
  if cardinality(p_image_urls) > 5 then raise exception 'ลงรูปได้สูงสุด 5 รูป'; end if;
  if cardinality(p_image_urls) = 0 or p_image_url is null then raise exception 'ใส่รูปอย่างน้อย 1 รูปก่อนโพสต์ขาย'; end if;
  -- รับเฉพาะรูปที่อัปโหลดผ่าน /api/upload ของคนนั้นเอง
  v_prefix := '^https://img\.liangduang\.com/auction-images/' || me.id::text || '/[A-Za-z0-9_-]+\.(webp|jpg)$';
  foreach u in array (p_image_urls || p_image_url) loop
    if u is null or u !~ v_prefix then raise exception 'ลิงก์รูปไม่ถูกต้อง'; end if;
  end loop;
  if (select count(*) from public.listings where seller_id = me.id and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'โพสต์ขายได้ไม่เกิน 20 รายการต่อวัน ลองใหม่พรุ่งนี้ครับ';
  end if;
  insert into public.listings (seller_id, seller_code, title, category, beetle, description, price, image_url, image_urls)
  values (me.id, me.twb_code, p_title, p_category, p_beetle, p_description, p_price, p_image_url, p_image_urls)
  returning id into new_id;
  return new_id;
end; $$;

-- ---------- แก้ไข (ผู้ขายเอง ก่อนขายแล้ว) ----------
create or replace function public.update_listing(p_id uuid, p_title text, p_category text, p_beetle text, p_description text, p_price integer)
returns void language plpgsql security definer set search_path = public as $$
declare l public.listings;
begin
  select * into l from public.listings where id = p_id and status <> 'removed' for update;
  if l.id is null then raise exception 'ไม่พบโพสต์ขายนี้'; end if;
  if l.seller_id is distinct from auth.uid() then raise exception 'แก้ได้เฉพาะรายการของตัวเอง'; end if;
  if l.status = 'sold' then raise exception 'รายการนี้ขายแล้ว แก้ไขไม่ได้'; end if;
  p_title := trim(coalesce(p_title, ''));
  p_description := trim(coalesce(p_description, ''));
  if char_length(p_title) not between 3 and 80 then raise exception 'ชื่อรายการต้องยาว 3-80 ตัวอักษร'; end if;
  if p_category is null or p_category not in ('ตัวเต็มวัย', 'ตัวอ่อน', 'อุปกรณ์การเลี้ยง', 'ของสะสม', 'อื่นๆ') then raise exception 'หมวดไม่ถูกต้อง'; end if;
  if p_beetle is null or p_beetle not in ('rhino', 'stag', 'flower', 'other') then raise exception 'เลือกชนิดด้วงก่อนครับ'; end if;
  if char_length(p_description) > 1000 then raise exception 'รายละเอียดยาวเกิน 1000 ตัวอักษร'; end if;
  if p_price is null or p_price not between 1 and 10000000 then raise exception 'ราคาขายต้องอยู่ระหว่าง 1 - 10,000,000 บาท'; end if;
  update public.listings set title = p_title, category = p_category, beetle = p_beetle, description = p_description, price = p_price, updated_at = now()
   where id = p_id;
end; $$;

-- ---------- เปลี่ยนสถานะ / ลบ (ผู้ขายเปลี่ยนได้ทุกสถานะ แอดมินลบได้อย่างเดียว) ----------
create or replace function public.set_listing_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare l public.listings;
begin
  if p_status is null or p_status not in ('active', 'reserved', 'sold', 'removed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  select * into l from public.listings where id = p_id and status <> 'removed' for update;
  if l.id is null then raise exception 'ไม่พบโพสต์ขายนี้'; end if;
  if l.seller_id is distinct from auth.uid() and not (p_status = 'removed' and public.forum_is_staff()) then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  update public.listings set status = p_status, updated_at = now() where id = p_id;
end; $$;

revoke all on function public.create_listing(text, text, text, text, integer, text, text[]) from public, anon;
revoke all on function public.update_listing(uuid, text, text, text, text, integer) from public, anon;
revoke all on function public.set_listing_status(uuid, text) from public, anon;
grant execute on function public.create_listing(text, text, text, text, integer, text, text[]) to authenticated;
grant execute on function public.update_listing(uuid, text, text, text, text, integer) to authenticated;
grant execute on function public.set_listing_status(uuid, text) to authenticated;
