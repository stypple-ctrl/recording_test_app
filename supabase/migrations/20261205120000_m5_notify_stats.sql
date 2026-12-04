-- M5 미제출 알림(SY-04)·녹음 자동 삭제(SY-05)·원장 대시보드(AD-05, AD-06). 추가만 함, 지우는 것 없음.
-- 문자 발송과 파일 삭제는 서버 함수 daily-jobs가 함 (키는 서버 환경변수에만). 주소는 analyze_url과 같은 곳에서 이름만 바꿈.

alter table public.submissions add column audio_deleted_at timestamptz; -- SY-05: 녹음 파일만 지운 때

insert into public.app_settings (key, value, note) values
  ('sms_enabled', 0, '미제출 알림 문자 전체 스위치 (1=켬, 0=끔). 시범 운영 3주차부터 켬'),
  ('sms_test_mode', 1, '1이면 문자를 실제로 보내지 않고 기록만 남김. 솔라피 준비 뒤 원장님 번호로 시험하고 0으로'),
  ('audio_keep_months', 12, '녹음 파일 보관 개월 수. 지나면 파일만 지우고 점수·피드백은 남김'),
  ('ai_monthly_limit_usd', 0, '이번 달 AI 예상 비용(달러)이 이 값을 넘으면 원장 화면에 경고. 0이면 경고 안 함(시범 2주 뒤 정함)'),
  ('usd_krw', 1400, '원장 화면에서 달러 비용을 원으로 바꿔 보여 줄 때 쓰는 환율');

-- SY-04: 내일(한국 날짜)이 마감인 숙제에서 아직 안 낸 학생 → 알림 대기. 같은 숙제는 한 번만(notifications 고유키).
-- 동의한 학생·학부모 번호가 있는 학생만. p_class/p_force는 자동 테스트용(가짜 반만, 스위치 무시).
create function public.queue_missing_reminders(p_class uuid default null, p_force boolean default false) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not p_force and coalesce((select value from public.app_settings where key = 'sms_enabled'), 0) <> 1 then return 0; end if;
  insert into public.notifications (student_id, assignment_id, type, phone, status)
  select s.id, a.id, 'missing_reminder', s.parent_phone, 'queued'
  from public.assignments a join public.students s on s.class_id = a.class_id
  where a.status = 'published' and a.remind_enabled
    and (p_class is null or a.class_id = p_class)
    and (a.due_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date + 1
    and s.is_active and s.consent_status = 'agreed' and s.parent_phone is not null
    and not exists (select 1 from public.submissions x where x.assignment_id = a.id and x.student_id = s.id)
  on conflict (student_id, assignment_id, type) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 서버 함수 daily-jobs 부르기 ({ job: 'sms' | 'cleanup' })
create function public.kick_daily(p_job text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text := replace((select decrypted_secret from vault.decrypted_secrets where name = 'analyze_url'), 'analyze-submission', 'daily-jobs');
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'job_secret');
begin
  perform net.http_post(url := v_url, body := jsonb_build_object('job', p_job),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-secret', v_secret), timeout_milliseconds := 5000);
end $$;

create function public.sms_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.queue_missing_reminders() > 0 then perform public.kick_daily('sms'); end if;
end $$;

select cron.schedule('sms-reminders', '0 11 * * *', 'select public.sms_tick()');                 -- 매일 20:00 (한국)
select cron.schedule('audio-cleanup', '0 18 * * *', $$select public.kick_daily('cleanup')$$);    -- 매일 03:00 (한국)

-- AD-05, AD-06 원장 대시보드: 최근 4주(진행 중 포함) 숙제 기준 반별·선생님별 숫자, 지난 4주 주별 추이, 이번 달 AI 사용량
-- expected = 학생×숙제 칸 수, submitted = 낸 칸 수, approved = 피드백 승인한 칸 수
create function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month timestamptz := date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  with cell as (
    select a.class_id, a.due_at, x.status
    from public.assignments a
    join public.classes c on c.id = a.class_id and c.is_active
    join public.students s on s.class_id = a.class_id and s.is_active
    left join public.submissions x on x.assignment_id = a.id and x.student_id = s.id and x.is_latest
    where a.status = 'published' and a.due_at >= now() - interval '28 days'
  ), per_class as (
    select c.id, c.name, c.homeroom_teacher_id, c.native_teacher_id,
      count(cell.class_id) as expected, count(cell.status) as submitted,
      count(*) filter (where cell.status = 'approved') as approved
    from public.classes c left join cell on cell.class_id = c.id
    where c.is_active group by c.id
  )
  select jsonb_build_object(
    'classes', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'expected', expected, 'submitted', submitted, 'approved', approved) order by name), '[]') from per_class),
    'teachers', (select coalesce(jsonb_agg(t order by t->>'name'), '[]') from (
      select jsonb_build_object('name', p.name, 'expected', sum(k.expected), 'submitted', sum(k.submitted), 'approved', sum(k.approved)) as t
      from public.profiles p join per_class k on p.id in (k.homeroom_teacher_id, k.native_teacher_id)
      where p.role = 'teacher' group by p.id, p.name) q),
    'weeks', (select jsonb_agg(to_jsonb(x) order by x.ago desc) from (
      select w as ago, count(cell.class_id) as expected, count(cell.status) as submitted,
        count(*) filter (where cell.status = 'approved') as approved
      from generate_series(0, 3) w
      left join cell on cell.due_at < now() - make_interval(days => 7 * w) and cell.due_at >= now() - make_interval(days => 7 * (w + 1))
      group by w) x),
    'ai', jsonb_build_object(
      'count', (select count(*) from public.analyses where created_at >= v_month),
      'usd', (select coalesce(sum(cost_estimate), 0) from public.analyses where created_at >= v_month),
      'limit_usd', (select value from public.app_settings where key = 'ai_monthly_limit_usd'),
      'usd_krw', (select value from public.app_settings where key = 'usd_krw'))
  ) into v from (select 1) one;
  return v;
end $$;

revoke execute on function public.queue_missing_reminders(uuid, boolean), public.kick_daily(text), public.sms_tick(), public.admin_stats()
  from public, anon, authenticated;
grant execute on function public.queue_missing_reminders(uuid, boolean) to service_role;
grant execute on function public.admin_stats() to authenticated;
