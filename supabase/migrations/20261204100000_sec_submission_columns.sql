-- 보안 점검 3번: 선생님은 제출 기록에서 "상태"만 바꿀 수 있음 (검토·승인용).
-- 녹음 파일 위치·학생·회차·지각 여부는 제출 함수(submit_attempt)만 정함.
revoke update on public.submissions from authenticated;
grant update (status) on public.submissions to authenticated;

-- 녹음 파일 위치는 항상 {숙제id}/{학생id}/{회차}.wav (서버 기능이 엉뚱한 파일을 읽지 않게)
alter table public.submissions
  add constraint submissions_audio_path_check
  check (audio_path = assignment_id::text || '/' || student_id::text || '/' || attempt_no::text || '.wav');
