# 계정 개설 체크리스트

원장님이 직접 만들어 주셔야 하는 계정입니다. 만든 뒤 알려 주시면 연결을 진행합니다.
비밀 키는 채팅에 붙여 넣지 말고, 안내드리는 위치(대시보드 또는 `.env`)에 직접 넣어 주세요.

## M0 (지금)
- [x] GitHub 저장소: `stypple-ctrl/recording_test_app`
- [ ] Supabase 프로젝트 생성 (리전: Northeast Asia (Seoul)) → Project URL과 anon key 알려 주기 (anon key는 공개용이라 알려 주셔도 됩니다)
- [ ] Cloudflare 계정 → Workers & Pages → Pages → GitHub 저장소 연결
  - 빌드 명령: 비워 둠 / 출력 폴더: `/` (저장소 루트)

## M1 전에 이 컴퓨터에 설치 (자동 테스트용)
- [ ] Docker Desktop (Supabase 로컬 DB로 권한(RLS) 테스트)
- [ ] Supabase CLI: `brew install supabase/tap/supabase`

## M3 전에
- [ ] Microsoft Azure 계정 + Speech 리소스 (발음 평가)
- [ ] Anthropic Console API 키 (이미 보유)

## M5 전에
- [ ] 솔라피 계정 + 발신번호 등록
