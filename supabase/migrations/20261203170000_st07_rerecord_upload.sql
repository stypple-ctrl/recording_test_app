-- ST-07 "다시 녹음" 뒤 같은 회차 번호로 다시 올릴 수 있게: 학생은 자기 녹음 파일 중
-- 아직 제출(submissions)에 쓰이지 않은 것만 덮어쓸 수 있음. 제출된 녹음은 그대로 보존.
create policy rec_student_replace on storage.objects for update to authenticated
  using (
    bucket_id = 'recordings'
    and (storage.foldername(name))[2] = public.my_student_id()::text
    and not exists (select 1 from public.submissions s where s.audio_path = objects.name)
  )
  with check (
    bucket_id = 'recordings'
    and (storage.foldername(name))[2] = public.my_student_id()::text
    and not exists (select 1 from public.submissions s where s.audio_path = objects.name)
    and exists (select 1 from public.assignments a
      where a.id::text = (storage.foldername(name))[1]
        and a.class_id = public.my_class_id() and a.status = 'published')
  );
