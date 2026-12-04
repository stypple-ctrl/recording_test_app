-- M6 시범 운영 지표(PRD 11장 "선생님 검토 시간 = T5 체류 시간")를 재려고 승인할 때 검토 화면에 머문 초를 남김.
-- 칸 추가만 하고, 승인 함수는 인자 하나(p_review_sec)를 더 받게 바꿈(옛 함수를 지우고 새로 만듦, 데이터는 그대로).

alter table public.feedbacks add column review_sec int; -- 한 건 승인까지 검토 화면에 있던 초 (일괄 승인은 비어 있음)

drop function public.approve_feedback(uuid, jsonb, int);

create function public.approve_feedback(p_submission uuid, p_final jsonb, p_stars int, p_review_sec int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sec int := case when p_review_sec between 0 and 3600 then p_review_sec end; -- 화면을 켜 두고 자리를 비운 경우는 빼려고 1시간 넘으면 버림
begin
  if not (public.is_admin() or public.teaches_submission(p_submission)) then raise exception 'forbidden'; end if;
  if p_stars not between 1 and 3 then raise exception 'bad_stars'; end if;
  if coalesce(trim(p_final->>'praise'), '') = '' then raise exception 'praise_required'; end if;
  insert into public.feedbacks (submission_id, final, stars, status, approved_by, approved_at, edited, review_sec)
  values (p_submission, p_final, p_stars, 'approved', public.my_profile_id(), now(), true, v_sec)
  on conflict (submission_id) do update set final = excluded.final, stars = excluded.stars, status = 'approved',
    approved_by = excluded.approved_by, approved_at = now(), review_sec = excluded.review_sec,
    edited = public.feedbacks.ai_draft is null
      or (public.feedbacks.ai_draft - 'stars' - 'answered_question') is distinct from excluded.final
      or public.feedbacks.stars is distinct from excluded.stars;
  update public.submissions set status = 'approved', reviewing_by = null where id = p_submission;
end $$;

revoke execute on function public.approve_feedback(uuid, jsonb, int, int) from public, anon;
grant execute on function public.approve_feedback(uuid, jsonb, int, int) to authenticated;
