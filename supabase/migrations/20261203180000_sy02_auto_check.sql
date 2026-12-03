-- SY-02 자동 점검 + 설정값 표 (작업계약서 12-4: 기준값은 코드가 아니라 설정 표에)
create table public.app_settings (
  key text primary key,
  value numeric not null,
  note text not null
);
alter table public.app_settings enable row level security;
create policy settings_read on public.app_settings for select to authenticated using (true);
create policy settings_admin on public.app_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

insert into public.app_settings (key, value, note) values
  ('silence_rms', 0.01, '이 음량(RMS, 0~1)보다 작은 0.05초 구간은 "조용함"으로 봄. 시범 운영 중 조정'),
  ('silent_ratio_max', 0.9, '조용한 구간이 이 비율(0~1)을 넘으면 "소리가 거의 없음" → 확인 필요');

-- 너무 짧거나(숙제별 최소 길이) 소리가 거의 없으면 제출 상태를 "확인 필요"로
create function public.submission_auto_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_min numeric;
  v_ratio numeric;
begin
  select min_sec into v_min from public.assignments where id = new.assignment_id;
  select value into v_ratio from public.app_settings where key = 'silent_ratio_max';
  if new.status = 'uploaded' and (
       new.duration_sec is null or new.duration_sec < v_min
       or (new.silent_ratio is not null and new.silent_ratio > coalesce(v_ratio, 0.9))
     ) then
    new.status := 'needs_check';
  end if;
  return new;
end $$;

create trigger submissions_auto_check before insert on public.submissions
  for each row execute function public.submission_auto_check();
revoke execute on function public.submission_auto_check() from public, anon, authenticated;
