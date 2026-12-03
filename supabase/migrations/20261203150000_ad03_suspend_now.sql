-- AD-03 선생님 사용 중지가 즉시 효과를 내도록.
-- 전: 사용 중지(로그인 차단)해도 이미 받은 출입증(최대 1시간) 동안 담당 반 데이터를 계속 읽을 수 있었음.
-- 후: 차단된 계정은 my_profile_id()가 비어서 teaches_class()·is_admin()이 바로 false.
create or replace function public.my_profile_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
  join auth.users u on u.id = p.user_id
  where p.user_id = auth.uid()
    and (u.banned_until is null or u.banned_until <= now())
$$;

-- 원장 확인도 같은 길(차단 확인 포함)을 거치게 함
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = public.my_profile_id()), false)
$$;
