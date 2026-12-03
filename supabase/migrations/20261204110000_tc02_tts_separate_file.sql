-- TC-02 코드 점검 6·10번
-- 10: 자동 음성은 {id}.tts.wav, 선생님 녹음은 {id}.wav → 서로 덮어쓰지 않음
-- 6: 자동 음성을 만든 문장을 기억 → 문장이 그대로면 다시 만들지 않음(애저 사용량 절약)
alter table public.assignments add column model_audio_text text;
alter table public.assignments drop constraint assignments_model_audio_path_check;
alter table public.assignments add constraint assignments_model_audio_path_check
  check (model_audio_path is null or model_audio_path in (id::text || '.wav', id::text || '.tts.wav'));
