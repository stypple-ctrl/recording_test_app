-- ST-01 학생 간편 로그인: 반 코드 → "누구세요?" 이름 고르기 → PIN 4자리
-- 아래 두 함수는 서버(Edge Function student-login)만 부름. 브라우저에서 직접 못 부름.

-- 반 코드로 학생 이름 목록 (활성 학생만, 이름 전체)
create function public.class_roster(p_class_code text)
returns table (student_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name from public.students s
  join public.classes c on c.id = s.class_id
  where c.class_code = upper(trim(p_class_code)) and c.is_active and s.is_active
  order by s.name
$$;

-- PIN 확인. 5번 틀리면 10분 잠김. 실패 횟수가 저장돼야 하므로 오류 대신 결과를 돌려줌.
create function public.check_student_pin(p_class_code text, p_student_id uuid, p_pin text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_st public.students;
begin
  select s.* into v_st from public.students s
    join public.classes c on c.id = s.class_id
    where s.id = p_student_id and c.class_code = upper(trim(p_class_code))
      and c.is_active and s.is_active
    for update of s;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_st.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', v_st.locked_until);
  end if;
  if v_st.pin_hash is null then return jsonb_build_object('ok', false, 'reason', 'no_pin'); end if;

  if v_st.pin_hash = extensions.crypt(p_pin, v_st.pin_hash) then
    update public.students set pin_fail_count = 0, locked_until = null where id = v_st.id;
    return jsonb_build_object('ok', true, 'student_id', v_st.id, 'name', v_st.name,
      'profile_id', v_st.profile_id);
  end if;

  if v_st.pin_fail_count + 1 >= 5 then
    update public.students set pin_fail_count = 0, locked_until = now() + interval '10 minutes'
      where id = v_st.id;
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', now() + interval '10 minutes');
  end if;
  update public.students set pin_fail_count = pin_fail_count + 1 where id = v_st.id;
  return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'tries_left', 4 - v_st.pin_fail_count);
end $$;

-- 원장이 PIN 정하기/바꾸기 (AD-02 화면에서 씀). 잠김도 풀어 줌.
create function public.set_student_pin(p_student_id uuid, p_pin text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_only'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception 'pin_must_be_4_digits'; end if;
  update public.students
    set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf')), pin_fail_count = 0, locked_until = null
    where id = p_student_id;
  if not found then raise exception 'student_not_found'; end if;
end $$;

revoke execute on function public.class_roster(text) from public, anon, authenticated;
revoke execute on function public.check_student_pin(text, uuid, text) from public, anon, authenticated;
grant execute on function public.class_roster(text) to service_role;
grant execute on function public.check_student_pin(text, uuid, text) to service_role;
revoke execute on function public.set_student_pin(uuid, text) from public, anon;
grant execute on function public.set_student_pin(uuid, text) to authenticated;
