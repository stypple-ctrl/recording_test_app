-- TC-01 숙제 만들기: 만든 사람은 서버가 자동으로 기록 (화면이 다른 사람 이름을 넣지 못하게)
alter table public.assignments alter column created_by set default public.my_profile_id();

create function public.assignments_keep_creator() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.created_by := coalesce(public.my_profile_id(), new.created_by);
  else new.created_by := old.created_by; end if;
  return new;
end $$;
create trigger assignments_keep_creator before insert or update on public.assignments
  for each row execute function public.assignments_keep_creator();

-- 숙제 설정값 범위 (PRD 5장: 최대 5분, 제출 횟수)
alter table public.assignments
  add constraint assignments_len_ok check (min_sec >= 0 and max_sec <= 300 and min_sec < max_sec),
  add constraint assignments_attempts_ok check (max_attempts between 1 and 10);
