# 계정 개설 체크리스트

원장님이 직접 만들어 주셔야 하는 계정입니다. 만든 뒤 알려 주시면 연결을 진행합니다.
비밀 키는 채팅에 붙여 넣지 말고, 안내드리는 위치(대시보드 또는 `.env`)에 직접 넣어 주세요.

## M0 (지금)
- [x] GitHub 저장소: `stypple-ctrl/recording_test_app`
- [x] Supabase 프로젝트 `speaking-box` (서울, 무료) — 2026-12-02 생성, 이 컴퓨터와 연결됨. DB 비밀번호는 `.env`에만 있음
- [x] Supabase CLI 설치·로그인

## M2 전에
- [ ] Cloudflare 계정 → Workers & Pages → Pages → GitHub 저장소 연결 (휴대폰 녹음 테스트용)
  - 빌드 명령: 비워 둠 / 출력 폴더: `/` (저장소 루트)

## M3 전에
- [ ] Microsoft Azure 계정 + Speech 리소스 (발음 평가)
- [ ] Anthropic Console API 키 (이미 보유)

## M5 전에
- [ ] 솔라피 계정 + 발신번호 등록

## 구글 로그인 (2026-12-05 완료)
- [x] Google Cloud 프로젝트 `speaking-box-login` → Google 인증 플랫폼 → 클라이언트 "Speaking Box 웹"
  - 승인된 JavaScript 원본: `https://speaking-box.pages.dev`, `http://localhost:5173`
  - 승인된 리디렉션 URI: `https://mbnvpqyzapmevhwwkzpt.supabase.co/auth/v1/callback`
- [x] Supabase → Authentication → Sign In / Providers → Google: 클라이언트 ID·비밀값 입력 (비밀값은 대시보드에만)
- 주소를 바꾸면(맞춤 도메인 등) 위 "승인된 JavaScript 원본"과 Supabase URL Configuration의 허용 주소에 새 주소를 추가
