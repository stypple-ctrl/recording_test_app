-- ST-02·03 학생 숙제 목록·보기: 내 반의 게시된 숙제 + 남은 횟수 + 지금 낼 수 있는지.
-- 규칙은 submit_attempt와 같음(제출 때 서버가 다시 검사함). 학생은 extra_attempts를 직접 못 보므로 여기서 계산.
create function public.my_homework()
returns table(
  id uuid, title text, type text, reference_text text, prompt_question text,
  due_at timestamptz, late_until timestamptz, min_sec int, max_sec int, max_attempts int, model_audio_path text,
  attempts_used int, attempts_left int, latest_status text, latest_is_late boolean, latest_submitted_at timestamptz,
  block_reason text
)
language sql stable security definer set search_path = '' as $$
  with me as (
    select s.id sid, s.class_id, s.consent_status from public.students s where s.id = public.my_student_id()
  ), a as (
    select a.*, me.sid, me.consent_status,
      coalesce(a.late_until, a.due_at + interval '3 days') eff_late,
      (select count(*) from public.submissions x where x.assignment_id = a.id and x.student_id = me.sid)::int used,
      (select coalesce(sum(e.count), 0) from public.extra_attempts e where e.assignment_id = a.id and e.student_id = me.sid)::int extra,
      exists (select 1 from public.extra_attempts e where e.assignment_id = a.id and e.student_id = me.sid and e.open_until >= now()) window_open
    from public.assignments a join me on a.class_id = me.class_id
    where a.status = 'published'
  )
  select a.id, a.title, a.type, a.reference_text, a.prompt_question,
    a.due_at, a.eff_late, a.min_sec, a.max_sec, a.max_attempts, a.model_audio_path,
    a.used, greatest(a.max_attempts + a.extra - a.used, 0),
    l.status, l.is_late, l.submitted_at,
    case
      when a.consent_status <> 'agreed' then 'consent_required'
      when now() > a.eff_late and not a.window_open then 'deadline_passed'
      when a.used >= a.max_attempts + a.extra then 'no_attempts_left'
      when l.status = 'approved' and not exists (select 1 from public.extra_attempts e
        where e.assignment_id = a.id and e.student_id = a.sid and e.created_at > l.submitted_at) then 'already_approved'
    end
  from a left join public.submissions l on l.assignment_id = a.id and l.student_id = a.sid and l.is_latest
  order by a.due_at
$$;
revoke execute on function public.my_homework() from public, anon;
grant execute on function public.my_homework() to authenticated;
