-- ปิดการไล่ดูรายชื่อไฟล์รูปทั้งหมดจากคนนอก (รันซ้ำได้)
-- รูปบนเว็บยังเปิดได้ปกติ เพราะ bucket เป็น public และลิงก์รูปไม่ผ่าน policy เหล่านี้
begin;
drop policy if exists "auction images are publicly readable" on storage.objects;
drop policy if exists "avatars are publicly readable" on storage.objects;
drop policy if exists "post images are publicly readable" on storage.objects;
drop policy if exists "users can see their own files" on storage.objects;
-- เจ้าของยังต้องเห็นไฟล์ตัวเอง ไม่งั้นอัปรูปโปรไฟล์ทับไฟล์เดิมไม่ได้
create policy "users can see their own files" on storage.objects for select to authenticated
  using (
    (bucket_id in ('avatars', 'auction-images') and (storage.foldername(name))[1] = auth.uid()::text)
    or (bucket_id = 'post-images' and owner = auth.uid())
  );
commit;
