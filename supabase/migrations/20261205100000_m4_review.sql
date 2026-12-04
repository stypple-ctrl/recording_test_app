-- M4 검토·승인 (TC-05 검토 중 표시·승인, TC-06 일괄 승인). 추가만 함, 지우는 것 없음.

-- TC-05 "다른 선생님이 보고 있으면 검토 중": 누가 언제 열었는지
alter table public.submissions add column reviewing_by uuid references public.profiles(id), add column reviewing_at timestamptz;

-- 검토 화면을 열어 둔 동안 30초마다 부름 → 나를 "보는 중"으로 적고, 2분 안에 다른 선생님이 보고 있었으면 그 이름
create function public.review_ping(p_submission uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.my_profile_id();
  v_other text;
begin
  if not (public.is_admin() or public.teaches_submission(p_submission)) then raise exception 'forbidden'; end if;
  select p.name into v_other from public.submissions s join public.profiles p on p.id = s.reviewing_by
    where s.id = p_submission and s.reviewing_by <> v_me and s.reviewing_at > now() - interval '2 minutes';
  if v_other is null then
    update public.submissions set reviewing_by = v_me, reviewing_at = now() where id = p_submission;
  end if;
  return v_other;
end $$;

-- 승인 한 건: 선생님이 고친 최종본과 별점을 저장하고 학생에게 공개
create function public.approve_feedback(p_submission uuid, p_final jsonb, p_stars int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.teaches_submission(p_submission)) then raise exception 'forbidden'; end if;
  if p_stars not between 1 and 3 then raise exception 'bad_stars'; end if;
  if coalesce(trim(p_final->>'praise'), '') = '' then raise exception 'praise_required'; end if;
  insert into public.feedbacks (submission_id, final, stars, status, approved_by, approved_at, edited)
  values (p_submission, p_final, p_stars, 'approved', public.my_profile_id(), now(), true)
  on conflict (submission_id) do update set final = excluded.final, stars = excluded.stars, status = 'approved',
    approved_by = excluded.approved_by, approved_at = now(),
    edited = public.feedbacks.ai_draft is null
      or (public.feedbacks.ai_draft - 'stars' - 'answered_question') is distinct from excluded.final
      or public.feedbacks.stars is distinct from excluded.stars;
  update public.submissions set status = 'approved', reviewing_by = null where id = p_submission;
end $$;

-- TC-06 일괄 승인: "검토 대기"이고 AI 초안이 있는 것만 초안 그대로 승인 → 승인한 개수
create function public.approve_many(p_submissions uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  select array_agg(s.id) into v_ids from public.submissions s join public.feedbacks f on f.submission_id = s.id
    where s.id = any(p_submissions) and s.status = 'review_ready' and s.is_latest and f.ai_draft is not null
      and f.status <> 'approved' and (public.is_admin() or public.teaches_submission(s.id));
  if v_ids is null then return 0; end if;
  update public.feedbacks set final = ai_draft - 'stars' - 'answered_question', status = 'approved',
    approved_by = public.my_profile_id(), approved_at = now(), edited = false
    where submission_id = any(v_ids);
  update public.submissions set status = 'approved', reviewing_by = null where id = any(v_ids);
  return cardinality(v_ids);
end $$;

revoke execute on function public.review_ping(uuid), public.approve_feedback(uuid, jsonb, int), public.approve_many(uuid[])
  from public, anon;
grant execute on function public.review_ping(uuid), public.approve_feedback(uuid, jsonb, int), public.approve_many(uuid[])
  to authenticated;
