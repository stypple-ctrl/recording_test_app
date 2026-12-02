-- M1: 7장 데이터 모델 10개 테이블 + RLS + 저장소 + 제출 함수
-- 원칙: 모든 테이블 RLS on, 학생 쓰기는 submit_attempt 함수로만.

create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

-- ───────────── 테이블 ─────────────

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role text not null check (role in ('student','teacher','admin')),
  name text not null,
  branch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  level text,
  schedule_text text,
  class_code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  homeroom_teacher_id uuid references public.profiles(id),
  native_teacher_id uuid references public.profiles(id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete set null,
  name text not null,
  grade text,
  school text,
  class_id uuid references public.classes(id),
  pin_hash text,
  pin_fail_count int not null default 0,
  locked_until timestamptz,
  parent_phone text,
  consent_status text not null default 'pending' check (consent_status in ('pending','agreed','refused')),
  consent_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id),
  created_by uuid references public.profiles(id),
  title text not null,
  type text not null check (type in ('reading','free_talk')),
  reference_text text,
  prompt_question text,
  model_audio_path text,
  due_at timestamptz not null,
  late_until timestamptz,               -- 비어 있으면 due_at + 3일
  min_sec int not null default 5,
  max_sec int not null default 300,     -- 원장님 결정: 최대 5분 (CHANGES 참고)
  max_attempts int not null default 3,
  remind_enabled boolean not null default true,
  status text not null default 'draft' check (status in ('draft','published','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id),
  student_id uuid not null references public.students(id),
  attempt_no int not null,
  audio_path text not null,
  source text not null check (source in ('record','upload')),
  original_filename text,
  duration_sec numeric,
  rms_avg numeric,
  silent_ratio numeric,
  is_late boolean not null default false,
  is_latest boolean not null default true,
  status text not null default 'uploaded'
    check (status in ('uploaded','analyzing','needs_check','failed','review_ready','approved')),
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_id, attempt_no)
);
create unique index submissions_one_latest on public.submissions (assignment_id, student_id) where is_latest;

create table public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.submissions(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued','running','done','error')),
  tries int not null default 0,
  next_run_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.submissions(id) on delete cascade,
  engine text not null default 'azure-pa',
  mode text check (mode in ('scripted','unscripted')),
  accuracy numeric, fluency numeric, completeness numeric, prosody numeric, pron_score numeric,
  transcript text,
  word_details jsonb,
  raw jsonb,
  cost_estimate numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.feedbacks (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique references public.submissions(id) on delete cascade,
  ai_draft jsonb,
  prompt_version text,
  final jsonb,
  stars int check (stars between 1 and 3),
  status text not null default 'draft' check (status in ('draft','approved')),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.extra_attempts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id),
  student_id uuid not null references public.students(id),
  granted_by uuid references public.profiles(id),
  count int not null default 1 check (count > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id),
  assignment_id uuid not null references public.assignments(id),
  type text not null default 'missing_reminder' check (type in ('missing_reminder')),
  phone text,
  message text,
  provider_msg_id text,
  status text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, assignment_id, type)   -- 같은 숙제 알림 1회만 (SY-04)
);

do $$
declare t text;
begin
  foreach t in array array['profiles','classes','students','assignments','submissions',
    'analysis_jobs','analyses','feedbacks','extra_attempts','notifications'] loop
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ───────────── 권한 판별 함수 (RLS 재귀 방지용 security definer) ─────────────

create function public.my_profile_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.profiles where user_id = auth.uid()
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where user_id = auth.uid()), false)
$$;

create function public.my_student_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.students s
  join public.profiles p on p.id = s.profile_id
  where p.user_id = auth.uid() and s.is_active
$$;

create function public.my_class_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select class_id from public.students where id = public.my_student_id()
$$;

create function public.teaches_class(p_class_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes c
    where c.id = p_class_id
      and public.my_profile_id() in (c.homeroom_teacher_id, c.native_teacher_id)
  )
$$;

create function public.teaches_assignment(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = p_assignment_id and public.teaches_class(a.class_id)
  )
$$;

create function public.teaches_submission(p_submission_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.submissions s
    where s.id = p_submission_id and public.teaches_assignment(s.assignment_id)
  )
$$;

-- ───────────── 접근 권한 ─────────────

revoke all on all tables in schema public from anon;

-- PIN 해시는 누구도 API로 읽을 수 없게 컬럼 단위로 막음
revoke select on public.students from authenticated;
grant select (id, profile_id, name, grade, school, class_id, pin_fail_count, locked_until,
  parent_phone, consent_status, consent_at, is_active, created_at, updated_at)
  on public.students to authenticated;

-- profiles
create policy profiles_read on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy profiles_admin on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- classes
create policy classes_read on public.classes for select to authenticated
  using (public.is_admin() or public.teaches_class(id) or id = public.my_class_id());
create policy classes_admin on public.classes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- students
create policy students_read on public.students for select to authenticated
  using (public.is_admin() or public.teaches_class(class_id) or id = public.my_student_id());
create policy students_admin on public.students for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- assignments
create policy assignments_read on public.assignments for select to authenticated
  using (public.is_admin() or public.teaches_class(class_id)
    or (class_id = public.my_class_id() and status = 'published'));
create policy assignments_write on public.assignments for all to authenticated
  using (public.is_admin() or public.teaches_class(class_id))
  with check (public.is_admin() or public.teaches_class(class_id));

-- submissions: 학생은 읽기만 (쓰기는 submit_attempt)
create policy submissions_read on public.submissions for select to authenticated
  using (public.is_admin() or student_id = public.my_student_id()
    or public.teaches_assignment(assignment_id));
create policy submissions_update on public.submissions for update to authenticated
  using (public.is_admin() or public.teaches_assignment(assignment_id))
  with check (public.is_admin() or public.teaches_assignment(assignment_id));

-- extra_attempts
create policy extra_read on public.extra_attempts for select to authenticated
  using (public.is_admin() or public.teaches_assignment(assignment_id));
create policy extra_insert on public.extra_attempts for insert to authenticated
  with check (public.is_admin() or public.teaches_assignment(assignment_id));

-- analysis_jobs / analyses: 교사·원장 읽기만 (쓰기는 서버)
create policy jobs_read on public.analysis_jobs for select to authenticated
  using (public.is_admin() or public.teaches_submission(submission_id));
create policy analyses_read on public.analyses for select to authenticated
  using (public.is_admin() or public.teaches_submission(submission_id));

-- feedbacks: 학생은 직접 못 읽음 → student_feedbacks() 로 승인본만
create policy feedbacks_read on public.feedbacks for select to authenticated
  using (public.is_admin() or public.teaches_submission(submission_id));
create policy feedbacks_update on public.feedbacks for update to authenticated
  using (public.is_admin() or public.teaches_submission(submission_id))
  with check (public.is_admin() or public.teaches_submission(submission_id));

-- notifications: 원장만
create policy notifications_read on public.notifications for select to authenticated
  using (public.is_admin());

-- ───────────── 학생용 함수 ─────────────

-- 승인된 내 피드백만 (ai_draft, teacher_note 제외)
create function public.student_feedbacks()
returns table (submission_id uuid, stars int, final jsonb, approved_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.submission_id, f.stars, f.final - 'teacher_note', f.approved_at
  from public.feedbacks f
  join public.submissions s on s.id = f.submission_id
  where f.status = 'approved' and s.student_id = public.my_student_id()
$$;

-- 제출: 녹음 파일을 먼저 recordings/{숙제}/{학생}/{회차}.wav 에 올린 뒤 호출
create function public.submit_attempt(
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
begin
  if v_sid is null then raise exception 'not_student'; end if;
  select * into v_st from public.students where id = v_sid;
  if v_st.consent_status <> 'agreed' then raise exception 'consent_required'; end if;

  select * into v_a from public.assignments where id = p_assignment_id;
  if not found or v_a.status <> 'published' or v_a.class_id is distinct from v_st.class_id then
    raise exception 'assignment_not_found';
  end if;
  if now() > coalesce(v_a.late_until, v_a.due_at + interval '3 days') then
    raise exception 'deadline_passed';
  end if;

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
    p_original_filename, p_duration_sec, p_rms_avg, p_silent_ratio, now() > v_a.due_at, true)
  returning * into v_row;

  insert into public.analysis_jobs (submission_id) values (v_row.id);
  return v_row;
end $$;

revoke execute on function public.submit_attempt(uuid, text, text, numeric, numeric, numeric) from public, anon;
revoke execute on function public.student_feedbacks() from public, anon;
grant execute on function public.submit_attempt(uuid, text, text, numeric, numeric, numeric) to authenticated;
grant execute on function public.student_feedbacks() to authenticated;

-- ───────────── 저장소 (비공개 버킷) ─────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('recordings', 'recordings', false, 20971520, array['audio/wav','audio/x-wav']),
  ('model-audio', 'model-audio', false, 20971520, array['audio/wav','audio/x-wav']);

-- recordings/{assignment_id}/{student_id}/{attempt}.wav
create policy rec_student_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'recordings'
    and (storage.foldername(name))[2] = public.my_student_id()::text
    and exists (select 1 from public.assignments a
      where a.id::text = (storage.foldername(name))[1]
        and a.class_id = public.my_class_id() and a.status = 'published')
  );
create policy rec_read on storage.objects for select to authenticated
  using (
    bucket_id = 'recordings' and (
      (storage.foldername(name))[2] = public.my_student_id()::text
      or public.is_admin()
      or exists (select 1 from public.assignments a
        where a.id::text = (storage.foldername(name))[1] and public.teaches_class(a.class_id))
    )
  );

-- model-audio/{assignment_id}.wav
create policy model_read on storage.objects for select to authenticated
  using (
    bucket_id = 'model-audio' and exists (select 1 from public.assignments a
      where a.id::text = split_part(name, '.', 1)
        and (public.is_admin() or public.teaches_class(a.class_id)
          or (a.class_id = public.my_class_id() and a.status = 'published')))
  );
create policy model_write on storage.objects for all to authenticated
  using (
    bucket_id = 'model-audio' and exists (select 1 from public.assignments a
      where a.id::text = split_part(name, '.', 1)
        and (public.is_admin() or public.teaches_class(a.class_id)))
  )
  with check (
    bucket_id = 'model-audio' and exists (select 1 from public.assignments a
      where a.id::text = split_part(name, '.', 1)
        and (public.is_admin() or public.teaches_class(a.class_id)))
  );
