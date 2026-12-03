-- ST-05 코드 점검 9번: 기침·부스럭 한 번으로 자동 멈춤이 켜지지 않게, 말소리가 이만큼 쌓인 뒤부터 조용한 시간을 셈
insert into public.app_settings (key, value, note) values
  ('auto_stop_voice_sec', 0.75, '따라 읽기 녹음: 말소리가 이 초만큼 쌓인 뒤부터 자동 멈춤을 셈 (기침 한 번으로 켜지지 않게)');
