-- TC-01 원장님 결정: 최소 녹음 길이 기본값 5초 → 2초 (자동 멈춤이 끝의 조용한 구간을 잘라 짧은 문장이 5초보다 짧아짐)
-- 이미 만든 숙제의 값은 그대로 둠
alter table public.assignments alter column min_sec set default 2;
