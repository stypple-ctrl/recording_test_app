-- 2026-12-03 PRD 점검 결정 반영 (CHANGES 참고). 추가만 함, 지우는 것 없음.

-- 결정 3: 반마다 피드백 강도
alter table public.classes add column feedback_level text not null default 'normal'
  check (feedback_level in ('basic','normal','advanced'));

-- 결정 2, 4: 선생님이 고친 받아쓰기, 색깔 막대 구간, 무작위 확인 3곳
alter table public.analyses
  add column transcript_edited text,
  add column segments jsonb,      -- [{start, end, kind: speech|music|korean|off_topic|silence}]
  add column spot_checks jsonb;   -- [{start, end}] x3

-- 선생님은 받아쓰기 수정 칸만 고칠 수 있음 (점수 등은 서버만)
revoke update on public.analyses from authenticated;
grant update (transcript_edited) on public.analyses to authenticated;
create policy analyses_update on public.analyses for update to authenticated
  using (public.is_admin() or public.teaches_submission(submission_id))
  with check (public.is_admin() or public.teaches_submission(submission_id));

-- 결정 5: 다시 녹음 요청 = 기회 +1, 요청일부터 3일 열림
alter table public.extra_attempts
  add column reason text not null default 'manual' check (reason in ('manual','redo_request')),
  add column open_until timestamptz not null default now() + interval '3 days';

-- submit_attempt: 마감이 지나도 열려 있는 추가 기회가 있으면 제출 가능, 그때는 지각 아님
create or replace function public.submit_attempt(
  p_assignment_id uuid,
  p_source text,
  p_original_filename text default null,
  p_duration_sec numeric default null,
  p_rms_avg numeric default null,
  p_silent_ratio numeric default null
) returns public.submissions
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid := public.my_student_id();
  v_st public.students;
  v_a public.assignments;
  v_last public.submissions;
  v_row public.submissions;
  v_used int;
  v_extra int;
  v_path text;
  v_past_deadline boolean;
  v_window_open boolean;
begin
  if v_sid is null then raise exception 'not_student'; end if;
  select * into v_st from public.students where id = v_sid;
  if v_st.consent_status <> 'agreed' then raise exception 'consent_required'; end if;

  select * into v_a from public.assignments where id = p_assignment_id;
  if not found or v_a.status <> 'published' or v_a.class_id is distinct from v_st.class_id then
    raise exception 'assignment_not_found';
  end if;

  v_past_deadline := now() > coalesce(v_a.late_until, v_a.due_at + interval '3 days');
  v_window_open := exists (select 1 from public.extra_attempts
    where assignment_id = p_assignment_id and student_id = v_sid and open_until >= now());
  if v_past_deadline and not v_window_open then raise exception 'deadline_passed'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_assignment_id::text || v_sid::text, 0));

  select count(*) into v_used from public.submissions
    where assignment_id = p_assignment_id and student_id = v_sid;
  select coalesce(sum(count), 0) into v_extra from public.extra_attempts
    where assignment_id = p_assignment_id and student_id = v_sid;
  if v_used >= v_a.max_attempts + v_extra then raise exception 'no_attempts_left'; end if;

  select * into v_last from public.submissions
    where assignment_id = p_assignment_id and student_id = v_sid and is_latest;
  if found and v_last.status = 'approved' and not exists (
    select 1 from public.extra_attempts
    where assignment_id = p_assignment_id and student_id = v_sid and created_at > v_last.submitted_at
  ) then raise exception 'already_approved'; end if;

  v_path := format('%s/%s/%s.wav', p_assignment_id, v_sid, v_used + 1);
  if not exists (select 1 from storage.objects where bucket_id = 'recordings' and name = v_path) then
    raise exception 'audio_missing';
  end if;

  update public.submissions set is_latest = false
    where assignment_id = p_assignment_id and student_id = v_sid and is_latest;

  insert into public.submissions (assignment_id, student_id, attempt_no, audio_path, source,
    original_filename, duration_sec, rms_avg, silent_ratio, is_late, is_latest)
  values (p_assignment_id, v_sid, v_used + 1, v_path, p_source,
    p_original_filename, p_duration_sec, p_rms_avg, p_silent_ratio,
    now() > v_a.due_at and not v_window_open, true)
  returning * into v_row;

  insert into public.analysis_jobs (submission_id) values (v_row.id);
  return v_row;
end $$;
