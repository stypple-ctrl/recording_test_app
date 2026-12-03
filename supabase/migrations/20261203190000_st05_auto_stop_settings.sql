-- ST-05 따라 읽기 녹음: 말한 뒤 조용하면 안내 후 자동으로 멈춤 (2026-12-03 원장님 결정). 기준값은 설정 표에.
insert into public.app_settings (key, value, note) values
  ('auto_stop_silent_sec', 5, '따라 읽기 녹음: 말한 뒤 이 초만큼 조용하면 "곧 멈춰요" 안내'),
  ('auto_stop_grace_sec', 3, '안내가 뜬 뒤 이 초 동안도 조용하면 녹음을 멈춤 (그사이 말하면 계속)');
