-- ลบโพสต์ขายที่จบแล้วอัตโนมัติ พร้อมรูปบน Cloudflare R2
-- รันใน Supabase SQL Editor หลังจาก sql/listings.sql (รันซ้ำได้) และหลังจาก functions/api/clean-photos.js ขึ้นเว็บจริงแล้ว
--
-- ทุกวันตี 3 (เวลาไทย):
--   1. ลบโพสต์ที่ขายแล้วหรือถูกลบเกิน 7 วัน (เผื่อผู้ขายกดผิด และให้แอดมินย้อนดูได้)
--   2. จดลิงก์รูปของโพสต์นั้นไว้ใน listing_photo_trash แล้วเรียก /api/clean-photos ให้ลบไฟล์จริงบน R2
-- เก็บรายการรูปไว้ 7 วัน ถ้าวันไหนเรียกไม่สำเร็จ วันถัดไปจะลบให้ใหม่เอง

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

create table if not exists public.listing_photo_trash (
  url text primary key,
  created_at timestamptz not null default now()
);
alter table public.listing_photo_trash enable row level security;
revoke all on public.listing_photo_trash from anon, authenticated;

-- รูปที่ลบได้: เฉพาะที่อยู่ในรายการข้างบน และไม่มีประมูลหรือโพสต์ขายไหนใช้อยู่
-- เรียกได้โดยไม่ต้องล็อกอิน (clean-photos ไม่มีรหัสลับ) คืนแค่ลิงก์รูปที่เลิกใช้แล้ว
-- R2 ลบได้ครั้งละไม่เกิน 1000 ไฟล์
create or replace function public.listing_photos_to_delete()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(url), '{}') from (
    select t.url from public.listing_photo_trash t
     where not exists (select 1 from public.auctions a where a.image_url = t.url or t.url = any(a.image_urls))
       and not exists (select 1 from public.listings l where l.image_url = t.url or t.url = any(l.image_urls))
     order by t.created_at desc limit 1000) x;
$$;
revoke all on function public.listing_photos_to_delete() from public;
grant execute on function public.listing_photos_to_delete() to anon, authenticated;

create or replace function public.purge_listings()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.listing_photo_trash where created_at < now() - interval '7 days';
  with gone as (
    delete from public.listings where status in ('sold', 'removed') and updated_at < now() - interval '7 days'
    returning image_url, image_urls
  ), kept as (
    insert into public.listing_photo_trash (url)
    select distinct u from gone, unnest(gone.image_urls || gone.image_url) u where u is not null
    on conflict (url) do update set created_at = now()
  )
  select count(*) into n from gone;
  if exists (select 1 from public.listing_photo_trash) then
    perform net.http_post(url := 'https://liangduang.com/api/clean-photos', timeout_milliseconds := 20000);
  end if;
  return n;
end; $$;
-- ให้ตัวตั้งเวลาเรียกได้เท่านั้น
revoke all on function public.purge_listings() from public, anon, authenticated;

select cron.schedule('purge-listings', '0 20 * * *', 'select public.purge_listings()'); -- 20:00 UTC = ตี 3 เวลาไทย
