-- กันคนดึงช่องทางติดต่อสมาชิกไปเป็นชุด (ส่วนที่ 1 จาก 2): เพิ่มฟังก์ชันใหม่ ยังไม่ปิดอะไร
-- ลำดับ: รันไฟล์นี้ -> ขึ้นหน้าเว็บใหม่ -> รัน sql/protect_contacts_2_lock.sql
-- รันซ้ำได้ ไม่ลบข้อมูลเดิม

-- ใครเปิดดูช่องทางติดต่อของใคร ใช้จำกัดจำนวนต่อวัน อ่านผ่าน API ไม่ได้
create table if not exists public.contact_views (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (viewer_id, target_id)
);
alter table public.contact_views enable row level security;
revoke all on public.contact_views from anon, authenticated;

-- ช่องทางติดต่อของสมาชิก 1 คน: ต้องล็อกอิน และดูได้ไม่เกิน 40 คนต่อ 24 ชม.
-- ไม่นับ: ตัวเอง ทีมงาน และคู่ซื้อขายที่ประมูลจบแล้ว
create or replace function public.member_contact(p_id uuid)
returns table (facebook_url text, line_id text)
language plpgsql security definer set search_path = public as $$
declare v_me uuid := auth.uid();
begin
  if v_me is null or not exists (select 1 from public.profiles p where p.id = v_me) then
    raise exception 'กรุณาเข้าสู่ระบบก่อน';
  end if;
  if exists (select 1 from public.account_suspensions s where s.user_id = v_me and s.lifted_at is null) then
    raise exception 'บัญชีนี้ถูกระงับการใช้งาน';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_id) then return; end if;

  if p_id <> v_me and not public.forum_is_staff() and not exists (
    select 1 from public.auctions a
     where not a.cancelled and a.ends_at <= now()
       and ((a.seller_id = v_me and a.leader_id = p_id) or (a.leader_id = v_me and a.seller_id = p_id))
  ) then
    -- ล็อกต่อคน กันยิงพร้อมกันหลายคำขอเพื่อข้ามจำนวนจำกัด
    perform pg_advisory_xact_lock(hashtextextended('member_contact:' || v_me::text, 0));
    if not exists (select 1 from public.contact_views v
                    where v.viewer_id = v_me and v.target_id = p_id and v.viewed_at > now() - interval '24 hours') then
      if (select count(*) from public.contact_views v
           where v.viewer_id = v_me and v.viewed_at > now() - interval '24 hours') >= 40 then
        raise exception 'วันนี้ดูช่องทางติดต่อครบ 40 คนแล้ว ลองใหม่พรุ่งนี้';
      end if;
      insert into public.contact_views (viewer_id, target_id) values (v_me, p_id)
      on conflict (viewer_id, target_id) do update set viewed_at = now();
    end if;
  end if;

  return query select p.facebook_url, p.line_id from public.profiles p where p.id = p_id;
end; $$;

-- โปรไฟล์ตัวเองแบบครบทุกช่อง
create or replace function public.my_profile()
returns setof public.profile_ranks
language sql stable security definer set search_path = public as $$
  select * from public.profile_ranks where id = auth.uid();
$$;

-- สมาชิกแบบครบทุกช่อง เฉพาะแอดมิน/ผู้ดูแล (ไม่ใส่ p_id = ทุกคน)
create or replace function public.admin_members(p_id uuid default null)
returns setof public.profile_ranks
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  return query select * from public.profile_ranks r where p_id is null or r.id = p_id;
end; $$;

revoke execute on function public.member_contact(uuid), public.my_profile(), public.admin_members(uuid) from public, anon;
grant execute on function public.member_contact(uuid), public.my_profile(), public.admin_members(uuid) to authenticated;
