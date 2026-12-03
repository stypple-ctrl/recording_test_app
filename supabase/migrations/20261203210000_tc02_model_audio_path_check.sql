-- TC-02 보안: 예시 음성 파일 위치는 항상 {숙제id}.wav 만 허용.
-- 선생님이 이 칸에 다른 경로를 적어 서버 기능이 엉뚱한 파일을 건드리게 하는 것을 DB에서 막음.
alter table public.assignments
  add constraint assignments_model_audio_path_check
  check (model_audio_path is null or model_audio_path = id::text || '.wav');
