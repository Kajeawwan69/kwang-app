-- ระงับบัญชี + หน้ารายงานผู้ที่น่าสงสัย (เฉพาะแอดมิน/ผู้ดูแล)
-- รันใน Supabase SQL Editor หลังจาก require_facebook_link.sql และ scam_reports.sql (รันซ้ำได้)
-- ระบบแค่รวบรวมสัญญาณให้คนตรวจ ไม่ระงับใครอัตโนมัติ

-- ---------- ตาราง ----------
-- เก็บทุกครั้งที่ระงับไว้เป็นประวัติ: lifted_at ว่าง = ยังระงับอยู่
create table if not exists public.account_suspensions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  removed_bids jsonb not null default '[]',   -- บิดที่ถูกลบตอนระงับ เก็บไว้ตรวจย้อนหลัง
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  lifted_by uuid references public.profiles(id) on delete set null,
  lifted_at timestamptz
);
create unique index if not exists account_suspensions_active on public.account_suspensions (user_id) where lifted_at is null;

-- คนที่แอดมินตรวจแล้วว่าไม่มีปัญหา: ซ่อนจากรายงาน จนกว่าจะมีสัญญาณใหม่ที่ไม่อยู่ใน signals
create table if not exists public.suspect_checks (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  signals text[] not null default '{}',
  checked_by uuid references public.profiles(id) on delete set null,
  checked_at timestamptz not null default now()
);

alter table public.account_suspensions enable row level security;
alter table public.suspect_checks enable row level security;
revoke all on public.account_suspensions, public.suspect_checks from anon, authenticated;
grant select on public.account_suspensions to authenticated;

-- เจ้าของบัญชีเห็นเหตุผลของตัวเอง ทีมงานเห็นทั้งหมด คนอื่นไม่เห็น
drop policy if exists "suspensions visible to owner and staff" on public.account_suspensions;
create policy "suspensions visible to owner and staff" on public.account_suspensions
  for select to authenticated using (user_id = auth.uid() or public.forum_is_staff());

-- ---------- กันบัญชีที่ถูกระงับ ----------
-- ใช้ trigger เพื่อให้กันได้ทุกทาง โดยไม่ต้องแก้ place_bid / create_auction / forum_* ทีละตัว
-- ยังล็อกอิน ดูเว็บ แก้โปรไฟล์ และส่งข้อความถึงแอดมิน (feedback) ได้ เพื่อให้ชี้แจงได้
create or replace function public.block_suspended()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.account_suspensions where user_id = auth.uid() and lifted_at is null) then
    raise exception 'บัญชีของคุณถูกระงับ ติดต่อแอดมินได้ที่แท็บแจ้งข้อเสนอแนะ';
  end if;
  return new;
end; $$;
revoke execute on function public.block_suspended() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['auction_bids', 'auctions', 'forum_threads', 'forum_replies', 'scam_reports',
                           'seller_reviews', 'posts', 'post_comments', 'post_likes'] loop
    execute format('drop trigger if exists block_suspended_insert on public.%I', t);
    execute format('create trigger block_suspended_insert before insert on public.%I
                    for each row execute function public.block_suspended()', t);
  end loop;
end $$;
-- แก้ข้อความเดิมก็ไม่ได้ (แต่ยังยกเลิกประมูลของตัวเองที่ไม่มีคนบิดได้)
drop trigger if exists block_suspended_update on public.auctions;
create trigger block_suspended_update before update of title, category, description on public.auctions
  for each row execute function public.block_suspended();
drop trigger if exists block_suspended_update on public.forum_threads;
create trigger block_suspended_update before update of title, body on public.forum_threads
  for each row execute function public.block_suspended();
drop trigger if exists block_suspended_update on public.seller_reviews;
create trigger block_suspended_update before update on public.seller_reviews
  for each row execute function public.block_suspended();

-- ---------- ปุ่มระงับ / ปลดระงับ ----------
-- p_remove_bids: ลบบิดของคนนี้ในประมูลที่ยังเปิดอยู่ แล้วคืนราคาและผู้นำตามบิดที่เหลือ  คืนค่าจำนวนบิดที่ลบ
create or replace function public.admin_suspend_user(p_user uuid, p_reason text, p_remove_bids boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare v_role text; v_id uuid; v_removed jsonb := '[]'; v_rows jsonb; a record; top record; n integer;
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  if p_user = auth.uid() then raise exception 'ระงับบัญชีตัวเองไม่ได้'; end if;
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'ไม่พบโปรไฟล์นี้'; end if;
  if v_role in ('admin', 'moderator') then raise exception 'ระงับบัญชีทีมงานไม่ได้ ต้องถอดสิทธิ์ก่อน'; end if;
  p_reason := trim(coalesce(p_reason, ''));
  if char_length(p_reason) not between 3 and 500 then raise exception 'ใส่เหตุผล 3-500 ตัวอักษร'; end if;
  if exists (select 1 from public.account_suspensions where user_id = p_user and lifted_at is null) then
    raise exception 'บัญชีนี้ถูกระงับอยู่แล้ว';
  end if;

  insert into public.account_suspensions (user_id, reason, created_by) values (p_user, p_reason, auth.uid())
  returning id into v_id;

  if p_remove_bids then
    for a in
      select x.id, x.start_price from public.auctions x
       where not x.cancelled and x.ends_at > now()
         and exists (select 1 from public.auction_bids b where b.auction_id = x.id and b.bidder_id = p_user)
       order by x.id for update
    loop
      with d as (delete from public.auction_bids where auction_id = a.id and bidder_id = p_user returning *)
      select jsonb_agg(to_jsonb(d)) into v_rows from d;
      v_removed := v_removed || coalesce(v_rows, '[]');
      select bidder_id, amount into top from public.auction_bids where auction_id = a.id order by amount desc, created_at limit 1;
      select count(*) into n from public.auction_bids where auction_id = a.id;
      update public.auctions
         set current_price = coalesce(top.amount, a.start_price), leader_id = top.bidder_id, bid_count = n
       where id = a.id;
    end loop;
    update public.account_suspensions set removed_bids = v_removed where id = v_id;
  end if;
  return jsonb_array_length(v_removed);
end; $$;

create or replace function public.admin_unsuspend_user(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  update public.account_suspensions set lifted_at = now(), lifted_by = auth.uid()
   where user_id = p_user and lifted_at is null;
  if not found then raise exception 'บัญชีนี้ไม่ได้ถูกระงับ'; end if;
end; $$;

-- ---------- รายงานผู้ที่น่าสงสัย ----------
create or replace function public.norm_fb(u text)
returns text language sql immutable set search_path = public as $$
  -- profile.php?id=... ต้องเก็บ id ไว้ ลิงก์แบบอื่นตัดส่วนหลัง ? ทิ้ง
  select nullif(case when s ~ '/profile\.php\?' then 'id:' || coalesce(substring(s from '[?&]id=([0-9]+)'), s)
                     else rtrim(split_part(split_part(s, '?', 1), '#', 1), '/') end, '')
  from (select regexp_replace(lower(trim(coalesce(u, ''))), '^(https?://)?((www|m|web|mbasic|touch|[a-z]{2}-[a-z]{2})\.)?', '') s) x;
$$;

-- คะแนนรวมของสัญญาณ: แสดงเมื่อ >= 3 และ >= 5 ถือว่าควรตรวจก่อน (รหัส TWB ที่ยืนยันแล้วหัก 2)
create or replace function public.admin_suspects()
returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  with bids as (
    select b.bidder_id, b.auction_id, b.amount, b.created_at, a.seller_id,
           b.amount - coalesce(lag(b.amount) over (partition by b.auction_id order by b.amount), a.start_price) as raise,
           greatest(coalesce(a.max_raise, 100), a.min_increment) as cap,
           (not a.cancelled and a.ends_at > now()) as live
      from public.auction_bids b join public.auctions a on a.id = b.auction_id
  ), agg as (
    select x.bidder_id, min(x.created_at) as first_bid, max(x.created_at) as last_bid, count(*) as bids,
           count(distinct x.auction_id) as auctions, count(distinct x.seller_id) as sellers,
           count(*) filter (where x.live) as live_bids, count(*) filter (where not x.live) as ended_bids,
           count(*) filter (where x.raise >= x.cap and x.created_at < p.created_at + interval '24 hours') as cap_bids
      from bids x join public.profiles p on p.id = x.bidder_id group by 1
  ), wins as (
    select leader_id, count(*) as n from public.auctions
     where not cancelled and ends_at <= now() and leader_id is not null group by 1
  ), base as (
    select p.*, public.norm_fb(p.facebook_url) as fb, tr.phone,
           g.first_bid, g.last_bid, coalesce(g.bids, 0) as bids, coalesce(g.auctions, 0) as auctions,
           coalesce(g.sellers, 0) as sellers, coalesce(g.live_bids, 0) as live_bids, coalesce(g.ended_bids, 0) as ended_bids, coalesce(g.cap_bids, 0) as cap_bids,
           coalesce(w.n, 0) as wins, extract(epoch from g.first_bid - p.created_at) as first_bid_secs
      from public.profiles p
      left join agg g on g.bidder_id = p.id
      left join wins w on w.leader_id = p.id
      left join public.twb_requests tr on tr.user_id = p.id
     where p.role = 'member'
  ), dup as (
    select public.norm_fb(facebook_url) as fb, count(*) as n from public.profiles
     where public.is_facebook_url(facebook_url) group by 1 having count(*) > 1
  ), scam as (
    select id, public.norm_fb(scammer_facebook) as fb, regexp_replace(coalesce(scammer_phone, ''), '[^0-9]', '', 'g') as phone
      from public.scam_reports where status <> 'cleared'
  ), sig as (
    select b.id, s.code, s.pts, s.val from base b cross join lateral (
      select 'scam' as code, 5 as pts, (select sc.id::text from scam sc
                where (public.is_facebook_url(b.facebook_url) and sc.fb = b.fb)
                   or (char_length(b.phone) >= 9 and position(b.phone in sc.phone) > 0) limit 1) as val
      union all select 'bad_fb', 3, case when b.fb is not null and not public.is_facebook_url(b.facebook_url) then b.facebook_url end
      union all select 'dup_fb', 3, (select d.n::text from dup d where d.fb = b.fb)
      union all select 'fast_bid', case when b.first_bid_secs <= 120 then 2 else 1 end,
                       case when b.first_bid_secs <= 600 then greatest(b.first_bid_secs, 0)::integer::text end
      union all select 'cap_bid', 2, case when b.cap_bids > 0 then b.cap_bids::text end
      union all select 'one_seller', 2, case when b.ended_bids >= 8 and b.sellers = 1 and b.wins = 0 then b.ended_bids::text end
      union all select 'no_contact', 1, case when b.bids > 0 and coalesce(trim(b.line_id), '') = '' and coalesce(trim(b.province), '') = '' then '1' end
      union all select 'no_contact', 1, case when b.bids = 0 and b.fb is not null and not public.is_facebook_url(b.facebook_url)
                                              and coalesce(trim(b.line_id), '') = '' and coalesce(trim(b.province), '') = '' then '1' end
      union all select 'was_suspended', 1, (select count(*)::text from public.account_suspensions x
                                             where x.user_id = b.id and x.lifted_at is not null having count(*) > 0)
    ) s where s.val is not null
  ), scored as (
    select id, sum(pts) as pts, array_agg(code order by pts desc, code) as codes,
           json_agg(json_build_object('code', code, 'val', val) order by pts desc, code) as signals
      from sig group by id
  ), rows as (
    select b.id, b.username, b.display_name, b.avatar_url, b.page_name, b.facebook_url, b.line_id, b.province, b.twb_code,
           b.created_at, b.first_bid, b.last_bid, b.bids, b.auctions, b.live_bids, b.wins,
           coalesce(s.signals, '[]') as signals, coalesce(s.codes, '{}') as codes,
           coalesce(s.pts, 0) - case when b.twb_code is not null then 2 else 0 end as score,
           su.reason as suspend_reason, su.created_at as suspended_at,
           jsonb_array_length(su.removed_bids) as removed_bids,
           (select coalesce(display_name, username) from public.profiles where id = su.created_by) as suspended_by,
           c.checked_at
      from base b
      left join scored s on s.id = b.id
      left join public.account_suspensions su on su.user_id = b.id and su.lifted_at is null
      -- ถือว่าตรวจแล้วเมื่อสัญญาณตอนนี้ทั้งหมดเคยถูกตรวจไปแล้ว
      left join public.suspect_checks c on c.user_id = b.id and coalesce(s.codes, '{}') <@ c.signals
  )
  select coalesce(json_agg(rows order by score desc, coalesce(last_bid, created_at) desc), '[]') into r
    from rows where score >= 3 or suspended_at is not null;
  return r;
end; $$;

-- ทำเครื่องหมายว่าตรวจแล้วไม่มีปัญหา (p_signals = สัญญาณที่แอดมินเห็นบนจอตอนกด) หรือยกเลิกเครื่องหมาย
create or replace function public.admin_check_suspect(p_user uuid, p_signals text[], p_ok boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.forum_is_staff() then raise exception 'ไม่มีสิทธิ์ดำเนินการ'; end if;
  if p_ok then
    insert into public.suspect_checks (user_id, signals, checked_by) values (p_user, coalesce(p_signals, '{}'), auth.uid())
    on conflict (user_id) do update set signals = excluded.signals, checked_by = excluded.checked_by, checked_at = now();
  else
    delete from public.suspect_checks where user_id = p_user;
  end if;
end; $$;

revoke execute on function public.admin_suspend_user(uuid, text, boolean), public.admin_unsuspend_user(uuid),
  public.admin_suspects(), public.admin_check_suspect(uuid, text[], boolean) from public, anon;
grant execute on function public.admin_suspend_user(uuid, text, boolean), public.admin_unsuspend_user(uuid),
  public.admin_suspects(), public.admin_check_suspect(uuid, text[], boolean) to authenticated;
