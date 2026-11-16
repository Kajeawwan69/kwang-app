-- เครดิตผู้ขาย (รหัสซื้อขาย): ดาว 1-5 + คอมเมนต์
-- รายชื่อผู้ขาย (TWB001...) มาจาก Google Script เดิมของผู้บ่าวขายด้วง (ดึงสดผ่าน API ไม่เก็บซ้ำใน Supabase)
-- ตารางนี้เก็บแค่ "รีวิว" ที่สมาชิกเว็บ LIANGDUANG ที่ login แล้วให้ไว้ ผูกกับ seller_code

create table public.seller_reviews (
  id uuid primary key default gen_random_uuid(),
  seller_code text not null,
  seller_name text not null,
  rater_id uuid not null references public.profiles(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (seller_code, rater_id)
);

alter table public.seller_reviews enable row level security;

create policy "anyone can read seller reviews"
on public.seller_reviews for select
using (true);

create policy "logged-in members can add a review"
on public.seller_reviews for insert
to authenticated
with check (auth.uid() = rater_id);

create policy "members can edit their own review"
on public.seller_reviews for update
to authenticated
using (auth.uid() = rater_id)
with check (auth.uid() = rater_id);

create policy "members can delete their own review"
on public.seller_reviews for delete
to authenticated
using (auth.uid() = rater_id);

create policy "admins and moderators can delete any review"
on public.seller_reviews for delete
to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role in ('admin', 'moderator')
));

grant select on public.seller_reviews to anon, authenticated;
grant insert, update, delete on public.seller_reviews to authenticated;

-- สรุปดาวเฉลี่ย + จำนวนรีวิวต่อผู้ขาย (คำนวณสดจากข้อมูลจริง)
-- ใช้ select * ภายใน view: ถ้าเพิ่มคอลัมน์ในตารางนี้ทีหลัง ต้อง drop+create view ใหม่ (ไม่งั้นคอลัมน์ใหม่จะไม่โชว์)
create view public.seller_rating_summary as
select
  seller_code,
  count(*) as review_count,
  round(avg(rating)::numeric, 2) as avg_rating
from public.seller_reviews
group by seller_code;

grant select on public.seller_rating_summary to anon, authenticated;
