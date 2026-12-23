-- กันคนดึงช่องทางติดต่อสมาชิกไปเป็นชุด (ส่วนที่ 2 จาก 2): ปิดช่องทางเดิม
-- รันหลังจากหน้าเว็บใหม่ขึ้นแล้วเท่านั้น (หน้าเว็บเก่าอ่านช่องที่ปิดโดยตรง จะล็อกอินไม่ขึ้น)
-- รันซ้ำได้ ไม่ลบข้อมูลเดิม
-- ย้อนกลับ: grant select on public.profiles, public.profile_ranks to anon, authenticated;

begin;

-- ---------- 1. กฎเดิมที่อ่าน profiles.role ตรงๆ ให้ใช้ฟังก์ชันแทน (ช่อง role กำลังจะถูกซ่อน) ----------
drop policy if exists "admins and moderators can delete any review" on public.seller_reviews;
create policy "admins and moderators can delete any review" on public.seller_reviews
  for delete to authenticated using (public.forum_is_staff());

drop policy if exists "twb requests visible to owner and staff" on public.twb_requests;
create policy "twb requests visible to owner and staff" on public.twb_requests
  for select to authenticated using (user_id = auth.uid() or public.forum_is_staff());

drop policy if exists "feedback visible to sender and staff" on public.feedback;
create policy "feedback visible to sender and staff" on public.feedback
  for select to authenticated using (user_id = auth.uid() or public.forum_is_staff());

-- ---------- 2. โปรไฟล์: เปิดอ่านเฉพาะช่องที่โชว์บนเว็บ ----------
-- ซ่อน: line_id, facebook_url, role, twb_requested, twb_requested_at
-- ช่องที่เพิ่มใหม่ในอนาคตจะถูกซ่อนไว้ก่อน ถ้าจะโชว์ต้อง grant เอง
revoke all on public.profiles from anon;
revoke select, truncate, references, trigger on public.profiles from authenticated;
grant select (id, username, display_name, avatar_url, created_at, page_name, rank_species, rank_species_th, bio, province, twb_code)
  on public.profiles to anon, authenticated;
revoke all on public.profile_ranks from anon, authenticated;

-- ---------- 3. ตารางของฟีเจอร์ที่ถอดออกจากเว็บแล้ว: ปิดการอ่าน ----------
revoke all on public.posts, public.post_likes, public.post_comments from anon, authenticated;
revoke all on public.beetle_stats, public.beetle_stats_ranked from anon, authenticated;

-- ---------- 4. ที่เก็บรูปเดิม: ลิงก์รูปยังเปิดได้ แต่ขอรายชื่อไฟล์ทั้งหมดไม่ได้ ----------
drop policy if exists "auction images are publicly readable" on storage.objects;
drop policy if exists "avatars are publicly readable" on storage.objects;
drop policy if exists "post images are publicly readable" on storage.objects;
drop policy if exists "users can see their own files" on storage.objects;
-- เจ้าของยังต้องเห็นไฟล์ตัวเอง ไม่งั้นอัปรูปโปรไฟล์ทับไฟล์เดิมไม่ได้
create policy "users can see their own files" on storage.objects for select to authenticated
  using (bucket_id in ('avatars', 'auction-images') and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 5. คำสั่งที่ต้องล็อกอิน: คนที่ไม่ล็อกอินเรียกไม่ได้เลย ----------
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('cancel_auction', 'create_auction', 'place_bid', 'request_twb_code',
                                'set_feedback_status', 'set_twb_code', 'set_user_role', 'submit_feedback')
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

commit;
