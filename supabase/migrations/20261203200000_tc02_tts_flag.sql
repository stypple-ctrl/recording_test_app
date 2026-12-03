-- TC-02 추가: 선생님 녹음이 없는 따라 읽기 숙제는 원어민 자동 음성(Azure)으로 예시 음성을 만듦 (2026-12-03 원장님 결정)
-- true면 지금 예시 음성이 자동 음성 → 문장을 고치면 다시 만들고, 선생님이 녹음하면 그걸로 바뀜
alter table public.assignments add column model_audio_tts boolean not null default false;

-- 이 숙제를 고칠 수 있는 사람인가 (숙제 쓰기 규칙 assignments_write와 같은 기준). 자동 음성 서버 함수가 부른 사람 로그인으로 확인
create function public.can_edit_assignment(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.assignments a
    where a.id = p_id and (public.is_admin() or public.teaches_class(a.class_id)))
$$;
revoke execute on function public.can_edit_assignment(uuid) from public, anon;
grant execute on function public.can_edit_assignment(uuid) to authenticated;
