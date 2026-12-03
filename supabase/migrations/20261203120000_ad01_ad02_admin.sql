-- AD-01 반 관리, AD-02 학생 관리 (CSV 일괄 등록, PIN 자동 발급·재발급)

-- PIN 관련 칸은 화면에서 직접 못 씀. PIN은 아래 함수로만 정함.
revoke insert, update on public.students from authenticated;
grant insert (name, grade, school, class_id, parent_phone, consent_status, consent_at, is_active)
  on public.students to authenticated;
grant update (name, grade, school, class_id, parent_phone, consent_status, consent_at, is_active)
  on public.students to authenticated;

-- 새 PIN을 만들어 저장하고, 원장에게 한 번만 보여 줌 (PIN 카드 인쇄용).
create function public.issue_pins(p_student_ids uuid[])
returns table(student_id uuid, name text, class_name text, class_code text, pin text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare r record; b bytea;
begin
  if not public.is_admin() then raise exception 'admin_only'; end if;
  for r in
    select s.id, s.name sname, c.name cname, c.class_code ccode
    from public.students s left join public.classes c on c.id = s.class_id
    where s.id = any(p_student_ids) order by c.name, s.name
  loop
    b := extensions.gen_random_bytes(2);
    pin := lpad(((get_byte(b, 0) * 256 + get_byte(b, 1)) % 10000)::text, 4, '0');
    update public.students
      set pin_hash = extensions.crypt(pin, extensions.gen_salt('bf')), pin_fail_count = 0, locked_until = null
      where id = r.id;
    student_id := r.id; name := r.sname; class_name := r.cname; class_code := r.ccode;
    return next;
  end loop;
end $$;

-- CSV 일괄 등록. 한 줄이라도 틀리면 전부 취소하고 'row_error:줄번호:이유'로 알려 줌.
-- p_rows: [{name, grade, school, class_name, parent_phone}, ...]
create function public.import_students(p_rows jsonb)
returns table(student_id uuid, name text, class_name text, class_code text, pin text)
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb; v_i int := 0; v_class uuid; v_name text; v_phone text; v_ids uuid[] := '{}'; v_id uuid;
begin
  if not public.is_admin() then raise exception 'admin_only'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'no_rows'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too_many_rows'; end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    v_name := nullif(trim(v_row->>'name'), '');
    if v_name is null then raise exception 'row_error:%:no_name', v_i; end if;
    select c.id into v_class from public.classes c
      where c.name = trim(v_row->>'class_name') and c.is_active;
    if v_class is null then raise exception 'row_error:%:class_not_found', v_i; end if;
    v_phone := nullif(regexp_replace(coalesce(v_row->>'parent_phone', ''), '[^0-9]', '', 'g'), '');
    if v_phone is not null and v_phone !~ '^01[0-9]{8,9}$' then raise exception 'row_error:%:bad_phone', v_i; end if;
    if exists (select 1 from public.students s where s.class_id = v_class and s.name = v_name and s.is_active) then
      raise exception 'row_error:%:duplicate', v_i;
    end if;
    insert into public.students (name, grade, school, class_id, parent_phone)
      values (v_name, nullif(trim(v_row->>'grade'), ''), nullif(trim(v_row->>'school'), ''), v_class, v_phone)
      returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return query select * from public.issue_pins(v_ids);
end $$;

revoke execute on function public.issue_pins(uuid[]) from public, anon;
revoke execute on function public.import_students(jsonb) from public, anon;
grant execute on function public.issue_pins(uuid[]) to authenticated;
grant execute on function public.import_students(jsonb) to authenticated;

-- CSV의 "반" 칸은 반 이름으로 찾으므로, 운영 중인 반끼리는 이름이 겹치면 안 됨.
create unique index classes_active_name on public.classes (name) where is_active;
