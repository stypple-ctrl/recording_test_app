# Speaking Box 🎙️

초등 영어학원용 **녹음 숙제 관리 앱**입니다.
학생은 휴대폰 브라우저에서 바로 녹음해 숙제를 내고, 선생님은 누가 냈는지·녹음 상태가 괜찮은지 한눈에 봅니다.
(다음 단계에서 AI가 발음·유창성을 분석하고, 선생님이 확인한 피드백만 학생에게 공개됩니다.)

> 이 저장소는 **바이브코딩 수업 예제**이기도 합니다. 비개발자 원장이 PRD를 쓰고, 코딩 에이전트(Claude Code)가 작업계약서에 따라 만들었습니다.
> 요구사항 전체: [docs/PRD.md](docs/PRD.md) · 변경 기록: [docs/CHANGES.md](docs/CHANGES.md) · 에이전트 규칙: [CLAUDE.md](CLAUDE.md)

---

## 직접 써 보기 (체험 계정)

주소: **https://speaking-box.pages.dev** — 공부·체험용 계정입니다. **모두 가짜 데이터**이며, 등장하는 이름은 모두 가상 인물입니다.

| 역할 | 어디서 | 아이디 | 비밀번호 |
|---|---|---|---|
| 학생 | 첫 화면 | 반 코드 `DEMO01` → **한예린** 누르기 | PIN `1234` |
| 선생님 (초4 Grape 담임) | 첫 화면 아래 [선생님 로그인] | `teacher@example.com` | `demo1234` |
| 원장 | 첫 화면 아래 [선생님 로그인] | `admin@example.com` | `demo1234` |

**체험할 때 지켜 주세요**
- 실제 이름·전화번호·목소리 등 **진짜 개인정보를 넣지 마세요.** (녹음은 "Hello" 정도로 충분합니다.)
- 다른 수강생도 같은 계정을 씁니다. 숙제·학생을 지우거나 선생님 계정을 정지하지 말아 주세요.
- **선생님 초대 메일을 실제 주소로 보내지 마세요.**
- 체험 데이터는 예고 없이 초기화되거나, 실제 운영 전에 계정이 삭제될 수 있습니다.

## 지금 되는 것

| 누가 | 기능 |
|---|---|
| 학생 | 반 코드 + 이름 + 4자리 PIN 로그인, 내 숙제 목록(마감·지각 표시), 브라우저에서 바로 녹음 또는 파일 올리기, 미리 듣기·다시 녹음, 녹음 중 읽을 문장 크게 보기, 따라 읽기는 조용하면 자동 멈춤, 제출 전 자동 점검(너무 짧음·너무 조용함), 끊겨도 이어서 녹음, 제출 축하, 내 제출 다시 듣기·다시 제출(최대 횟수까지) |
| 선생님 | 내 반 숙제 만들기·복사·게시, 예시 음성 직접 녹음 또는 원어민 자동 음성(Azure, 설정 시), **엑셀(CSV)로 숙제 한꺼번에 등록**, 안 낸 학생 명단 |
| 원장 | 반·학생·선생님 관리, 학생 CSV 일괄 등록, PIN 발급·출력 카드, 녹음 동의 상태, 선생님 기능 전부 |

진행 단계: M0 준비 ✅ · M1 데이터·로그인 ✅ · M2 숙제·제출 ✅(실기기 확인 중) · M3 AI 분석 ⏳ · M4 검토·피드백 · M5 알림·대시보드 · M6 시범 운영

## 기술 구성

- **화면**: 바닐라 JavaScript(ES 모듈) PWA, 빌드 도구·프레임워크 없음
- **서버**: [Supabase](https://supabase.com) — Postgres + 행 단위 권한(RLS), 비공개 Storage, Edge Functions(Deno)
- **배포**: Cloudflare Pages (정적 파일 그대로)
- **외부 서비스**: Microsoft Azure Speech(원어민 음성·발음 평가), Claude API(피드백 초안, M3), 솔라피(문자, M5)

```
index.html            화면 틀 + 스타일
src/
  main.js, auth.js, api.js, ui.js, config.js(공개 키만)
  i18n/ko.js          화면 문구 전부 (여기만 고치면 문구가 바뀜)
  student/ teacher/ admin/ audio/
supabase/
  migrations/         DB 표·권한 규칙(RLS)·서버 함수
  functions/          student-login, admin-users, tts-model-audio
tests/                자동 테스트 (권한 격리, 제출 규칙, CSV, 오디오)
scripts/              시험용 서버, 체험 계정 준비
docs/                 PRD, 변경 기록, DB 설명, 계정 준비 목록
```

## 내 컴퓨터에서 실행하기

Python 3만 있으면 됩니다. 화면은 이미 연결된 체험 서버(Supabase)를 씁니다.

```bash
git clone https://github.com/stypple-ctrl/recording_test_app.git
cd recording_test_app
python3 scripts/dev_server.py 5173
```

브라우저(크롬 권장)에서 `http://localhost:5173` 을 엽니다. 마이크 권한을 허용해야 녹음됩니다.
(시험용 서버는 이 컴퓨터에서만 열리고, `.env` 같은 점(.) 파일은 내보내지 않습니다.)

## 내 Supabase로 직접 세우기

1. Supabase 프로젝트를 만들고 `supabase link`
2. `.env.example`을 `.env`로 복사해 값 채우기 (**`.env`는 절대 커밋하지 않기**)
3. `supabase db push` 로 `supabase/migrations/` 적용
4. `supabase functions deploy student-login admin-users tts-model-audio`
5. Azure 음성을 쓰려면 함수 비밀값에 `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` 등록
6. `src/config.js`의 주소·공개(publishable) 키를 내 프로젝트 것으로 바꾸기

자동 테스트: `node --test tests/` — 권한 테스트는 `.env`의 서버 비밀 키가 필요하고 **가짜 데이터(ID `00000000-…`)만** 만들고 지웁니다.

## 보안에서 신경 쓴 것

바이브코딩 앱이 가장 많이 뚫리는 지점을 중심으로 막았고, 자동 테스트로 확인합니다.

- **권한은 서버(RLS)에서만**: 학생은 자기 것만, 선생님은 자기 반만. 화면에서 버튼을 숨기는 것에 의존하지 않음
- **비밀 키는 서버에만**: 화면에는 공개용 키 하나뿐. 비밀 키는 `.env`(저장소 밖)와 서버 함수 환경변수
- **PIN은 bcrypt 해시**로 저장, 5번 틀리면 10분 잠금
- **서버 함수는 DB에 저장된 값을 믿지 않음**: 파일 경로는 서버가 정하고, DB도 정해진 모양만 허용
- 녹음 보관함은 비공개, 학부모 동의 없는 학생은 제출 불가

## 라이선스

수업·학습용 예제입니다. 상업적으로 쓰려면 저장소 소유자에게 문의해 주세요.
