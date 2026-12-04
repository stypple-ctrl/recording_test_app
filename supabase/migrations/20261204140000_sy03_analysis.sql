-- SY-03 AI 분석 작업 돌리기 + TC-09 [다시 분석]
-- 흐름: 제출(analysis_jobs 추가) → DB가 서버 함수 analyze-submission을 바로 부름(pg_net)
--       → 실패하면 1분·5분 뒤 다시(pg_cron이 1분마다 확인) → 3번째도 실패하면 "분석 실패"
-- 서버 함수 주소와 비밀 신호(job_secret)는 저장소에 안 올리고 Supabase Vault에만 둠:
--   select vault.create_secret('https://<프로젝트>.supabase.co/functions/v1/analyze-submission', 'analyze_url');
--   select vault.create_secret('<무작위 문자열, 서버 함수 JOB_SECRET과 같게>', 'job_secret');
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

insert into public.app_settings (key, value, note) values
  ('azure_chunk_sec', 25, 'Azure 발음 평가에 한 번에 보내는 녹음 길이(초). Azure가 30초 넘는 뒷부분을 버려서 그보다 짧게'),
  ('check_min_words', 3, '알아들은 영어 단어가 이보다 적으면 "확인 필요" (Claude도 안 부름)'),
  ('check_min_completeness', 50, '따라 읽기 완성도(0~100)가 이보다 낮으면 "확인 필요"'),
  ('star_read3_pron', 85, '따라 읽기 ★★★: 발음 종합 이상'),
  ('star_read3_completeness', 90, '따라 읽기 ★★★: 완성도 이상'),
  ('star_read2_pron', 70, '따라 읽기 ★★: 발음 종합 이상'),
  ('star_free3_pron', 80, '자유 말하기 ★★★: 발음 종합 이상 + 질문에 맞게 대답'),
  ('star_free2_pron', 65, '자유 말하기 ★★: 발음 종합 이상'),
  ('free_short_words', 10, '자유 말하기에서 단어가 이보다 적으면 "내용이 짧음" (★★★ 안 줌)'),
  ('retry_1_min', 1, '분석 실패 뒤 첫 재시도까지(분)'),
  ('retry_2_min', 5, '두 번째 재시도까지(분). 그래도 실패하면 "분석 실패"'),
  ('analysis_daily_max', 150, '하루(한국 시간) 최대 AI 피드백 건수. 넘으면 "분석 실패"로 두고 다음 날 [다시 분석]. 체험 계정 남용·비용 폭주 방지'),
  ('claude_usd_in_mtok', 0.10, 'Claude 입력 100만 토큰당 달러 (Haiku 5.5, 2026-12 기준). 비용 기록용'),
  ('claude_usd_out_mtok', 0.50, 'Claude 출력 100만 토큰당 달러 (Haiku 5.5). 비용 기록용'),
  ('azure_usd_per_hour', 0, 'Azure 발음 평가 1시간당 달러. 무료 요금제(F0)라 0. 유료로 바꾸면 고침')
on conflict (key) do nothing;

-- 서버 함수 부르기. 어떤 오류가 나도 제출은 막지 않음 (1분마다 다시 확인하니까)
create function public.kick_analysis(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'analyze_url');
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'job_secret');
begin
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(url := v_url, body := jsonb_build_object('job_id', p_job),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-secret', v_secret));
exception when others then
  raise warning 'kick_analysis: %', sqlerrm;
end $$;

create function public.analysis_jobs_kick() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.state = 'queued' and new.next_run_at <= now() then perform public.kick_analysis(new.id); end if;
  return null;
end $$;
create trigger analysis_jobs_kick after insert or update of state, next_run_at on public.analysis_jobs
  for each row execute function public.analysis_jobs_kick();

-- 서버 함수가 작업을 맡음 → 분석에 필요한 정보. 맡을 수 없으면 null
create function public.claim_analysis_job(p_job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid;
  v_today timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_set jsonb := (select jsonb_object_agg(key, value) from public.app_settings);
begin
  update public.analysis_jobs set state = 'running', tries = tries + 1
    where id = p_job and state = 'queued' and next_run_at <= now()
    returning submission_id into v_sid;
  if not found then return null; end if;

  -- 하루 한도는 Claude를 부른 건만 셈 (말이 없는 녹음·자동 테스트의 무음 파일은 Claude를 안 부름)
  if (select count(*) from public.analyses where updated_at >= v_today and raw->>'model' is not null)
       >= coalesce((v_set->>'analysis_daily_max')::numeric, 150) then
    update public.analysis_jobs set state = 'error', last_error = 'daily_limit' where id = p_job;
    update public.submissions set status = 'failed' where id = v_sid and status in ('uploaded', 'analyzing');
    return null;
  end if;

  update public.submissions set status = 'analyzing' where id = v_sid and status = 'uploaded';
  return (select jsonb_build_object(
      'submission_id', s.id, 'audio_path', s.audio_path,
      'type', a.type, 'title', a.title, 'reference_text', a.reference_text, 'prompt_question', a.prompt_question,
      'grade', st.grade, 'feedback_level', c.feedback_level, 'settings', v_set)
    from public.submissions s
    join public.assignments a on a.id = s.assignment_id
    join public.students st on st.id = s.student_id
    join public.classes c on c.id = a.class_id
    where s.id = v_sid);
end $$;

-- 분석 결과 저장 + 상태: 2차 점검에 걸렸거나 이미 "확인 필요"면 그대로, 아니면 "검토 대기"
create function public.finish_analysis_job(p_job uuid, p_analysis jsonb, p_draft jsonb, p_prompt_version text, p_stars int, p_check text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid;
begin
  select submission_id into v_sid from public.analysis_jobs where id = p_job and state = 'running' for update;
  if not found then return; end if;

  insert into public.analyses (submission_id, mode, accuracy, fluency, completeness, prosody, pron_score,
    transcript, word_details, raw, cost_estimate)
  values (v_sid, p_analysis->>'mode', (p_analysis->>'accuracy')::numeric, (p_analysis->>'fluency')::numeric,
    (p_analysis->>'completeness')::numeric, (p_analysis->>'prosody')::numeric, (p_analysis->>'pron_score')::numeric,
    p_analysis->>'transcript', p_analysis->'word_details', p_analysis->'raw' || jsonb_build_object('check', p_check),
    (p_analysis->>'cost_estimate')::numeric)
  on conflict (submission_id) do update set mode = excluded.mode, accuracy = excluded.accuracy, fluency = excluded.fluency,
    completeness = excluded.completeness, prosody = excluded.prosody, pron_score = excluded.pron_score,
    transcript = excluded.transcript, word_details = excluded.word_details, raw = excluded.raw,
    cost_estimate = coalesce(public.analyses.cost_estimate, 0) + excluded.cost_estimate;

  insert into public.feedbacks (submission_id, ai_draft, prompt_version, stars)
  values (v_sid, p_draft, p_prompt_version, p_stars)
  on conflict (submission_id) do update set ai_draft = excluded.ai_draft, prompt_version = excluded.prompt_version,
    stars = excluded.stars, final = null, edited = false
    where public.feedbacks.status <> 'approved';

  update public.submissions
    set status = case when status = 'needs_check' or p_check is not null then 'needs_check' else 'review_ready' end
    where id = v_sid and status <> 'approved';
  update public.analysis_jobs set state = 'done', last_error = null where id = p_job;
end $$;

-- 실패: Azure·Claude가 바쁨(429)이면 횟수 안 세고 잠시 뒤, 아니면 1분·5분 뒤, 3번째 실패면 "분석 실패"
create function public.fail_analysis_job(p_job uuid, p_error text, p_busy boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_job public.analysis_jobs;
  v_min numeric;
begin
  select * into v_job from public.analysis_jobs where id = p_job and state = 'running' for update;
  if not found then return; end if;
  if p_busy then
    -- ponytail: 바쁨은 끝없이 다시 시도. 하루 한도가 비용은 막아 줌
    update public.analysis_jobs set state = 'queued', tries = tries - 1, last_error = p_error,
      next_run_at = now() + (20 + random() * 40) * interval '1 second' where id = p_job;
  elsif v_job.tries < 3 then
    select value into v_min from public.app_settings
      where key = case when v_job.tries = 1 then 'retry_1_min' else 'retry_2_min' end;
    update public.analysis_jobs set state = 'queued', last_error = p_error,
      next_run_at = now() + coalesce(v_min, 5) * interval '1 minute' where id = p_job;
  else
    update public.analysis_jobs set state = 'error', last_error = p_error where id = p_job;
    update public.submissions set status = 'failed' where id = v_job.submission_id and status in ('uploaded', 'analyzing');
  end if;
end $$;

-- 1분마다: 오래 멈춘 작업은 실패 처리, 때가 된 재시도는 서버 함수 부름
create function public.analysis_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select id from public.analysis_jobs where state = 'running' and updated_at < now() - interval '4 minutes' loop
    perform public.fail_analysis_job(r.id, 'timeout', false);
  end loop;
  for r in select id from public.analysis_jobs where state = 'queued' and next_run_at <= now() order by next_run_at limit 10 loop
    perform public.kick_analysis(r.id);
  end loop;
end $$;
select cron.schedule('analysis-tick', '* * * * *', 'select public.analysis_tick()');

-- TC-09 [다시 분석]: 그 반 선생님·원장. 승인된 것은 안 됨
create function public.reanalyze_submission(p_submission uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  if not (public.is_admin() or public.teaches_submission(p_submission)) then raise exception 'forbidden'; end if;
  select status into v_status from public.submissions where id = p_submission;
  if v_status = 'approved' then raise exception 'already_approved'; end if;
  if exists (select 1 from public.analysis_jobs where submission_id = p_submission and state = 'running') then
    raise exception 'analysis_running';
  end if;
  update public.submissions set status = 'analyzing' where id = p_submission and status in ('failed', 'review_ready');
  insert into public.analysis_jobs (submission_id) values (p_submission)
  on conflict (submission_id) do update set state = 'queued', tries = 0, next_run_at = now(), last_error = null;
end $$;

revoke execute on function public.kick_analysis(uuid), public.analysis_jobs_kick(), public.analysis_tick(),
  public.claim_analysis_job(uuid), public.finish_analysis_job(uuid, jsonb, jsonb, text, int, text),
  public.fail_analysis_job(uuid, text, boolean), public.reanalyze_submission(uuid)
  from public, anon, authenticated;
grant execute on function public.claim_analysis_job(uuid), public.finish_analysis_job(uuid, jsonb, jsonb, text, int, text),
  public.fail_analysis_job(uuid, text, boolean) to service_role;
grant execute on function public.reanalyze_submission(uuid) to authenticated;
