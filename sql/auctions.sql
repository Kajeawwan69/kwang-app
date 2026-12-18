-- ระบบประมูล + โปรไฟล์ + ผูกรหัส TWB กับบัญชีเว็บ
-- รันใน Supabase SQL Editor ครั้งเดียว (หลังจากรันไฟล์ sql เดิมทั้งหมดแล้ว)
--
-- กติกาที่ตกลงกันไว้ (บังคับที่ฐานข้อมูล ไม่ใช่แค่หน้าเว็บ แก้ผ่าน API ตรงๆ ไม่ได้):
--   1) ลงประมูลได้เฉพาะบัญชีที่แอดมินผูกรหัส TWB ให้แล้ว
--   2) บิดได้เฉพาะสมาชิกที่ล็อกอินและกรอกชื่อเพจ + Facebook ครบ
--   3) ผู้ขายตั้งราคาเริ่ม ขั้นบิดขั้นต่ำ ระยะเวลา 1-7 วัน
--      ถ้ามีคนบิดใน 5 นาทีสุดท้าย ต่อเวลาให้อีก 5 นาทีนับจากตอนบิด
--   4) จบแล้วประกาศผู้ชนะ ผู้ซื้อ/ผู้ขายติดต่อกันเองทาง Facebook / Line เว็บไม่ถือเงิน

-- ---------- 1. โปรไฟล์: คอลัมน์ใหม่ ----------
alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists province text;
alter table public.profiles add column if not exists twb_code text unique;          -- แอดมินเป็นคนตั้งเท่านั้น
alter table public.profiles add column if not exists twb_requested text;            -- สมาชิกกรอกขอผูกรหัสเอง
alter table public.profiles add column if not exists twb_requested_at timestamptz;

-- ปิดช่องโหว่เดิม: เดิม grant insert ทั้งแถว ทำให้สมัครใหม่แล้วใส่ role='admin' เองได้
-- ตอนนี้ให้ insert/update ได้เฉพาะคอลัมน์โปรไฟล์ทั่วไป (role / twb_code ต้องผ่านฟังก์ชันของแอดมิน)
revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, username, display_name, avatar_url, page_name, line_id, facebook_url,
              rank_species, rank_species_th, bio, province)
  on public.profiles to authenticated;
grant update (page_name, line_id, facebook_url, avatar_url, bio, province)
  on public.profiles to authenticated;

-- สมาชิกขอผูกรหัส TWB (แอดมินจะตรวจกับรายชื่อใน Google Sheet แล้วกดอนุมัติ)
create or replace function public.request_twb_code(code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  code := upper(trim(code));
  if code !~ '^TWB[0-9A-Z-]{1,20}$' then raise exception 'รูปแบบรหัสไม่ถูกต้อง (เช่น TWB0123)'; end if;
  update public.profiles set twb_requested = code, twb_requested_at = now() where id = auth.uid();
end; $$;
grant execute on function public.request_twb_code(text) to authenticated;

-- แอดมิน/ผู้ดูแล อนุมัติ (code = รหัส) หรือยกเลิกการผูก (code = null)
create or replace function public.set_twb_code(target_id uuid, code text)
returns void language plpgsql security definer set search_path = public as $$
declare caller_role text;
begin
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role is null or caller_role not in ('admin', 'moderator') then
    raise exception 'ไม่มีสิทธิ์ดำเนินการ';
  end if;
  update public.profiles
     set twb_code = nullif(upper(trim(code)), ''), twb_requested = null, twb_requested_at = null
   where id = target_id;
end; $$;
grant execute on function public.set_twb_code(uuid, text) to authenticated;

-- view เดิมใช้ p.* ต้องสร้างใหม่ ไม่งั้นไม่เห็นคอลัมน์ที่เพิ่งเพิ่ม
drop view if exists public.profile_ranks;
create view public.profile_ranks as
select
  p.*,
  coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 as points,
  case
    when coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 >= 51 then 'adult'
    when coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 >= 31 then 'pupa'
    when coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 >= 16 then 'l3'
    when coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 >= 8  then 'l2'
    when coalesce(pc.n, 0) * 3 + coalesce(cc.n, 0) * 1 >= 3  then 'l1'
    else 'egg'
  end as rank_stage
from public.profiles p
left join (select author_id, count(*) n from public.posts group by author_id) pc on pc.author_id = p.id
left join (select author_id, count(*) n from public.post_comments group by author_id) cc on cc.author_id = p.id;
grant select on public.profile_ranks to anon, authenticated;

-- ---------- 2. ตารางประมูล ----------
create table if not exists public.auctions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  seller_code text not null,                 -- รหัส TWB ของผู้ขาย ณ ตอนลง
  title text not null check (char_length(title) between 3 and 80),
  category text not null default 'อื่นๆ' check (category in ('ด้วงกว่าง', 'ด้วงคีม', 'ด้วงดอกไม้', 'หนอน/ไข่', 'อื่นๆ')),
  description text not null default '' check (char_length(description) <= 1000),
  image_url text,
  start_price integer not null check (start_price > 0),
  min_increment integer not null check (min_increment > 0),
  current_price integer not null,
  bid_count integer not null default 0,
  leader_id uuid references public.profiles(id) on delete set null,
  ends_at timestamptz not null,
  cancelled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists auctions_ends_at_idx on public.auctions (ends_at);
create index if not exists auctions_seller_idx on public.auctions (seller_id);

create table if not exists public.auction_bids (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.auctions(id) on delete cascade,
  bidder_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null,
  created_at timestamptz not null default now()
);
create index if not exists auction_bids_auction_idx on public.auction_bids (auction_id, amount desc);
create index if not exists auction_bids_bidder_idx on public.auction_bids (bidder_id);

alter table public.auctions enable row level security;
alter table public.auction_bids enable row level security;

create policy "auctions are viewable by everyone" on public.auctions for select using (true);
create policy "bids are viewable by everyone" on public.auction_bids for select using (true);

-- อ่านได้อย่างเดียว เขียนทุกอย่างต้องผ่านฟังก์ชันด้านล่าง (กันการแก้ราคา/เวลาเองผ่าน API)
grant select on public.auctions, public.auction_bids to anon, authenticated;

-- ---------- 3. ฟังก์ชัน ----------
create or replace function public.create_auction(
  p_title text, p_category text, p_description text, p_image_url text,
  p_start_price integer, p_min_increment integer, p_duration_hours integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles; new_id uuid;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if me.twb_code is null then raise exception 'ต้องมีรหัส TWB ที่ผูกกับบัญชีก่อน จึงจะลงประมูลได้'; end if;
  if p_duration_hours is null or p_duration_hours < 24 or p_duration_hours > 168 then
    raise exception 'ระยะเวลาประมูลต้องอยู่ระหว่าง 1-7 วัน';
  end if;
  if p_start_price is null or p_start_price <= 0 then raise exception 'ราคาเริ่มต้องมากกว่า 0'; end if;
  if p_min_increment is null or p_min_increment <= 0 then raise exception 'ขั้นบิดต้องมากกว่า 0'; end if;
  insert into public.auctions (seller_id, seller_code, title, category, description, image_url,
                               start_price, min_increment, current_price, ends_at)
  values (me.id, me.twb_code, trim(p_title), coalesce(p_category, 'อื่นๆ'), coalesce(trim(p_description), ''),
          p_image_url, p_start_price, p_min_increment, p_start_price,
          now() + make_interval(hours => p_duration_hours))
  returning id into new_id;
  return new_id;
end; $$;
grant execute on function public.create_auction(text, text, text, text, integer, integer, integer) to authenticated;

create or replace function public.place_bid(p_auction_id uuid, p_amount integer)
returns public.auctions language plpgsql security definer set search_path = public as $$
declare a public.auctions; me public.profiles; min_ok integer;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  if coalesce(trim(me.page_name), '') = '' or coalesce(trim(me.facebook_url), '') = '' then
    raise exception 'กรอกชื่อเพจและลิงก์ Facebook ในโปรไฟล์ให้ครบก่อนบิด';
  end if;

  -- ล็อกแถวไว้ กันสองคนบิดพร้อมกันแล้วราคาเพี้ยน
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

  insert into public.auction_bids (auction_id, bidder_id, amount) values (a.id, me.id, p_amount);

  update public.auctions
     set current_price = p_amount,
         bid_count = bid_count + 1,
         leader_id = me.id,
         -- กันบิดตัดหน้าวินาทีสุดท้าย: เหลือไม่ถึง 5 นาที ต่อเป็น 5 นาทีนับจากตอนนี้
         ends_at = greatest(ends_at, now() + interval '5 minutes')
   where id = a.id
  returning * into a;
  return a;
end; $$;
grant execute on function public.place_bid(uuid, integer) to authenticated;

-- ผู้ขายยกเลิกได้เฉพาะตอนที่ยังไม่มีใครบิด / แอดมิน-ผู้ดูแลยกเลิกได้ทุกเมื่อ
create or replace function public.cancel_auction(p_auction_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.auctions; caller_role text;
begin
  select * into a from public.auctions where id = p_auction_id for update;
  if a.id is null then raise exception 'ไม่พบรายการประมูลนี้'; end if;
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role in ('admin', 'moderator') then
    null;
  elsif a.seller_id = auth.uid() then
    if a.bid_count > 0 then raise exception 'มีคนบิดแล้ว ยกเลิกเองไม่ได้ ติดต่อแอดมิน'; end if;
  else
    raise exception 'ไม่มีสิทธิ์ยกเลิกรายการนี้';
  end if;
  update public.auctions set cancelled = true where id = a.id;
end; $$;
grant execute on function public.cancel_auction(uuid) to authenticated;

-- ---------- 4. รูปสินค้า ----------
insert into storage.buckets (id, name, public) values ('auction-images', 'auction-images', true)
on conflict (id) do nothing;

create policy "auction images are publicly readable"
on storage.objects for select using (bucket_id = 'auction-images');

create policy "users upload auction images into their own folder"
on storage.objects for insert to authenticated
with check (bucket_id = 'auction-images' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "users delete their own auction images"
on storage.objects for delete to authenticated
using (bucket_id = 'auction-images' and (storage.foldername(name))[1] = auth.uid()::text);
