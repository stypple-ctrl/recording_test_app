# Speaking Box 데이터 구조 (SCHEMA)

> 기준일: 2026-12-02 · 기준 파일: `supabase/migrations/20261202100000_m1_schema.sql`
> 1~5장은 **Supabase에 실제로 만들어진 상태**입니다. 6장은 PRD 점검(grilling) 중 나온 결정으로, **아직 반영하지 않은 예정 사항**입니다.

## 1. 한눈에 보기

```mermaid
erDiagram
  profiles ||--o| students : "학생 계정"
  profiles ||--o{ classes : "담임·원어민"
  classes ||--o{ students : "소속"
  classes ||--o{ assignments : "숙제"
  assignments ||--o{ submissions : "제출"
  students ||--o{ submissions : "제출"
  submissions ||--o| analysis_jobs : "분석 대기"
  submissions ||--o| analyses : "AI 점수"
  submissions ||--o| feedbacks : "피드백"
  assignments ||--o{ extra_attempts : "재도전"
  students ||--o{ extra_attempts : "재도전"
  students ||--o{ notifications : "문자"
  assignments ||--o{ notifications : "문자"
```

| 묶음 | 테이블 | 한 줄 설명 |
| --- | --- | --- |
| 사람·반 | `profiles` | 로그인 계정과 역할 (학생 / 선생님 / 원장) |
| | `classes` | 반 |
| | `students` | 학생 명단 |
| 숙제·제출 | `assignments` | 숙제 |
| | `submissions` | 제출 기록 (낼 때마다 1줄) |
| | `extra_attempts` | 재도전 허락 기록 |
| AI·피드백 | `analysis_jobs` | AI 분석 대기줄 |
| | `analyses` | AI 발음 점수 |
| | `feedbacks` | 피드백 초안·최종본 |
| 기타 | `notifications` | 미제출 문자 발송 기록 |
| 파일 | `recordings`, `model-audio` (저장소) | 학생 녹음, 선생님 예시 음성 |

모든 테이블에 `id`(uuid), `created_at`, `updated_at`(수정 시 자동 갱신)이 있습니다. 아래 표에서는 생략합니다.

## 2. 테이블 상세

### profiles — 로그인 계정
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `user_id` | uuid, 고유 | Supabase 로그인 계정 (계정 삭제 시 함께 삭제) |
| `role` | `student` / `teacher` / `admin` | 역할 |
| `name` | 글자 | 이름 |
| `branch_id` | uuid, 빈칸 가능 | 나중에 여러 지점용. 지금은 안 씀 |

### classes — 반
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `name` | 글자 | 반 이름 |
| `level` | 글자 | 레벨 |
| `schedule_text` | 글자 | 수업 시간 안내 |
| `class_code` | 6자리, 고유 | 학생 로그인용 반 코드. 자동 생성 |
| `homeroom_teacher_id` | → profiles | 담임 선생님 |
| `native_teacher_id` | → profiles | 원어민 선생님 |
| `is_active` | 예/아니오 (기본: 예) | 비활성화 여부 |
| `feedback_level` | `basic`(기초) / `normal`(보통, 기본) / `advanced`(심화) | 학생에게 알려 줄 문법 실수 양 |

### students — 학생
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `profile_id` | → profiles, 고유 | 학생 로그인 계정 |
| `name`, `grade`, `school` | 글자 | 이름, 학년, 학교 |
| `class_id` | → classes | 소속 반 |
| `pin_hash` | 글자 | PIN 4자리를 암호로 바꾼 값. **누구도 API로 못 읽음** |
| `pin_fail_count`, `locked_until` | 숫자, 시각 | PIN 틀린 횟수, 잠금 해제 시각 |
| `parent_phone` | 글자 | 학부모 연락처 |
| `consent_status` | `pending` / `agreed` / `refused` (기본: pending) | 녹음 동의 상태. `agreed`가 아니면 제출 불가 |
| `consent_at` | 시각 | 동의한 날 |
| `is_active` | 예/아니오 | 재원 여부 |

### assignments — 숙제
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `class_id` | → classes | 어느 반 숙제인지. 여러 반이면 반마다 1줄 |
| `created_by` | → profiles | 만든 선생님 |
| `title` | 글자 | 제목 |
| `type` | `reading`(낭독) / `free_talk`(자유 말하기) | 유형 |
| `reference_text` | 글자 | 낭독형: 읽을 문장 |
| `prompt_question` | 글자 | 자유 말하기: 질문 |
| `model_audio_path` | 글자 | 예시 음성 파일 위치 |
| `model_audio_tts` | 참/거짓 | 예시 음성이 원어민 자동 음성(Azure)이면 참. 선생님이 녹음하면 거짓 |
| `model_audio_text` | 글 | 자동 음성을 만든 문장. 문장이 그대로면 다시 만들지 않음 |
| `due_at` | 시각 | 마감 |
| `late_until` | 시각, 빈칸 가능 | 지각 제출 마감. 비어 있으면 마감 + 3일 |
| `min_sec` | 숫자 (기본 5) | 최소 녹음 길이(초) |
| `max_sec` | 숫자 (기본 **300**) | 최대 녹음 길이(초). 원장님 결정으로 5분 |
| `max_attempts` | 숫자 (기본 3) | 최대 제출 횟수 |
| `remind_enabled` | 예/아니오 (기본: 예) | 미제출 문자 보낼지 |
| `status` | `draft` / `published` / `closed` | 임시저장 / 게시 / 종료 |

### submissions — 제출 기록
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `assignment_id` | → assignments | 숙제 |
| `student_id` | → students | 학생 |
| `attempt_no` | 숫자 | 몇 번째 제출인지 (숙제·학생별로 겹치지 않음) |
| `audio_path` | 글자 | `recordings/{숙제}/{학생}/{회차}.wav` |
| `source` | `record` / `upload` | 바로 녹음 / 파일 올리기 |
| `original_filename` | 글자 | 올린 파일 원래 이름 |
| `duration_sec`, `rms_avg`, `silent_ratio` | 숫자 | 길이, 평균 소리 크기, 무음 비율 |
| `is_late` | 예/아니오 | 지각 제출 |
| `is_latest` | 예/아니오 | 공식 제출본(마지막 제출). 숙제·학생별로 1개만 |
| `status` | 아래 표 | 진행 상태 |
| `submitted_at` | 시각 | 제출 시각 |

| status | 뜻 | 학생 화면 표시 |
| --- | --- | --- |
| `uploaded` | 업로드 완료 | 제출 완료 |
| `analyzing` | AI 분석 중 | 제출 완료 |
| `review_ready` | 선생님 검토 대기 | 제출 완료 |
| `needs_check` | 확인 필요 (짧음, 무음 등) | 선생님 확인 중 |
| `failed` | 분석 실패 | 제출 완료 |
| `approved` | 승인 완료 | 피드백 도착 |

### extra_attempts — 재도전 허락
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `assignment_id`, `student_id` | → 숙제, 학생 | 누구에게 |
| `granted_by` | → profiles | 허락한 선생님 |
| `count` | 숫자 (기본 1) | 추가 기회 수 |
| `reason` | `manual`(재도전 열기) / `redo_request`(다시 녹음 요청) | 왜 줬는지 |
| `open_until` | 시각 (기본: 만든 때 + 3일) | 이때까지는 숙제 마감이 지나도 제출 가능, 지각 아님 |

### analysis_jobs — AI 분석 대기줄
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `submission_id` | → submissions, 고유 | 분석할 제출 |
| `state` | `queued` / `running` / `done` / `error` | 진행 상태 |
| `tries` | 숫자 | 시도 횟수 |
| `next_run_at` | 시각 | 다음 시도 시각 |
| `last_error` | 글자 | 마지막 오류 |

### analyses — AI 발음 점수 (학생은 못 봄)
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `submission_id` | → submissions, 고유 | 제출 |
| `engine` | 글자 (기본 `azure-pa`) | 사용한 AI |
| `mode` | `scripted`(낭독) / `unscripted`(자유) | 평가 방식 |
| `accuracy`, `fluency`, `completeness`, `prosody`, `pron_score` | 숫자 | 정확도, 유창성, 완성도, 인토네이션, 종합 |
| `transcript` | 글자 | AI가 받아 적은 문장 |
| `transcript_edited` | 글자 | 선생님이 고친 문장 (선생님이 고칠 수 있는 유일한 칸) |
| `segments` | JSON | 색깔 막대용 구간 판정 (말 / 노래·음악 / 한국어·딴 얘기 / 무음) |
| `spot_checks` | JSON | 무작위 확인 3곳 (10초씩) |
| `word_details` | JSON | 단어별 오류 |
| `raw` | JSON | AI 응답 원본 |
| `cost_estimate` | 숫자 | 이 분석 비용 |

### feedbacks — 피드백
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `submission_id` | → submissions, 고유 | 제출 |
| `ai_draft` | JSON | AI 초안 (학생 못 봄) |
| `prompt_version` | 글자 | AI 지시문 버전 |
| `final` | JSON | 선생님이 고친 최종본 |
| `stars` | 1~3 | 별점 |
| `status` | `draft` / `approved` | 승인 여부 |
| `approved_by`, `approved_at` | → profiles, 시각 | 승인한 사람, 시각 |
| `edited` | 예/아니오 | 선생님이 AI 초안을 고쳤는지 |

### notifications — 문자 발송 기록 (원장만 봄)
| 칸 | 형식 | 설명 |
| --- | --- | --- |
| `student_id`, `assignment_id` | → 학생, 숙제 | 누구, 어느 숙제 |
| `type` | `missing_reminder` | 미제출 알림 |
| `phone`, `message` | 글자 | 받는 번호, 내용 |
| `provider_msg_id`, `status`, `sent_at` | | 솔라피 발송 결과 |

같은 학생·숙제·종류로는 1번만 기록됩니다 (중복 발송 방지).

### app_settings — 설정값 (원장만 바꿈, 모두 읽음)
| 키 | 기본값 | 뜻 |
| --- | --- | --- |
| `silence_rms` | 0.01 | 이보다 작은 음량의 0.05초 구간은 "조용함" |
| `silent_ratio_max` | 0.9 | 조용한 구간 비율이 이걸 넘으면 "확인 필요" |
| `auto_stop_silent_sec` | 5 | 따라 읽기 녹음: 말한 뒤 이 초만큼 조용하면 "곧 멈춰요" 안내 |
| `auto_stop_grace_sec` | 3 | 안내 뒤 이 초 동안도 조용하면 녹음 자동 멈춤 |
| `auto_stop_voice_sec` | 0.75 | 말소리가 이 초만큼 쌓인 뒤부터 자동 멈춤을 셈 (기침 한 번으로 안 켜짐) |

제출이 들어올 때 `submissions_auto_check` 트리거가 길이(숙제 `min_sec`)와 조용한 구간 비율을 보고 `needs_check`로 정함 (SY-02).

## 3. 누가 무엇을 볼 수 있나 (열쇠 규칙)

| 테이블 | 학생 | 선생님 | 원장 |
| --- | --- | --- | --- |
| profiles | 내 것만 | 내 것만 | 전부 + 수정 |
| classes | 내 반 | 담당 반 | 전부 + 수정 |
| students | 나만 | 담당 반 학생 | 전부 + 수정 |
| assignments | 내 반의 게시된 숙제 | 담당 반 (만들기·수정 가능) | 전부 |
| submissions | 내 제출 (쓰기는 제출 함수로만) | 담당 반 (상태 변경 가능) | 전부 |
| extra_attempts | 안 보임 | 담당 반 (추가 가능) | 전부 |
| analysis_jobs, analyses | 안 보임 | 담당 반 (읽기만, `analyses.transcript_edited`만 수정) | 전부 (같음) |
| feedbacks | 직접은 안 보임 → `student_feedbacks()`로 승인본만 | 담당 반 (수정·승인) | 전부 |
| notifications | 안 보임 | 안 보임 | 전부 (읽기만) |
| 로그인 안 한 사람 | 아무것도 못 봄 | | |

- AI 분석 결과 저장, 문자 발송 기록은 서버(관리자 열쇠)만 씁니다.
- `students.pin_hash`, `pin_fail_count`, `locked_until`, `profile_id`는 원장도 화면에서 직접 쓸 수 없습니다(PIN은 함수로만).
- 운영 중인 반끼리는 이름이 겹칠 수 없습니다(CSV의 "반" 칸을 이름으로 찾기 때문).
- `students.pin_hash`는 원장 포함 누구도 API로 읽을 수 없습니다. 그래서 학생 표를 읽을 때는 `select=*`가 안 되고 칸 이름을 적어야 합니다.

## 4. 함수

| 함수 | 누가 | 하는 일 |
| --- | --- | --- |
| `submit_attempt(숙제, 방식, 파일명, 길이, 소리크기, 무음비율)` | 학생 | 녹음 파일이 올라가 있는지 확인 → 동의·반·게시 여부·마감·남은 횟수·승인 후 재제출 검사 → 제출 기록 추가, 이전 제출은 공식본에서 내림, AI 분석 대기줄에 등록 |
| `set_student_pin(학생, PIN)` | 원장 | PIN 4자리 정하기/바꾸기, 잠김도 풀어 줌 (암호로 바꿔 저장) |
| `import_students(학생 목록)` | 원장 | CSV 일괄 등록. 한 줄이라도 틀리면 전부 취소하고 `row_error:줄:이유`. 등록 후 PIN 발급 |
| `issue_pins(학생들)` | 원장 | 새 PIN을 만들어 암호로 저장하고, PIN 카드용으로 한 번만 돌려줌 |
| 서버 함수 `admin-users` | 원장 | 선생님 목록(이메일·가입 여부·사용 중지), 초대(메일 또는 링크), 사용 중지·다시 사용 |
| `class_roster(반 코드)`, `check_student_pin(반 코드, 학생, PIN)` | 서버만 (로그인 함수) | 반 코드로 이름 목록, PIN 확인. 5번 틀리면 10분 잠김 |
| `student_feedbacks()` | 학생 | 승인된 내 피드백만 돌려줌. 별점, 최종본(선생님 메모 제외), 승인 시각 |
| `my_profile_id()`, `my_student_id()`, `my_class_id()`, `is_admin()` | 내부용 | 열쇠 규칙에서 "나"를 판별 (사용 중지된 계정은 my_profile_id·is_admin이 비거나 false) |
| `teaches_class()`, `teaches_assignment()`, `teaches_submission()` | 내부용 | "내가 담당하는 반인가" 판별 |

**제출이 거부되는 경우 (서버 메시지)**

| 메시지 | 이유 |
| --- | --- |
| `not_student` | 학생 계정이 아님 |
| `consent_required` | 학부모 동의 안 됨 |
| `assignment_not_found` | 없는 숙제, 게시 안 됨, 다른 반 숙제 |
| `deadline_passed` | 지각 제출 기간도 지남 (열려 있는 다시 녹음 요청도 없음) |
| `no_attempts_left` | 제출 횟수 다 씀 |
| `already_approved` | 이미 승인됨 (재도전 허락 필요) |
| `audio_missing` | 녹음 파일을 먼저 올리지 않음 |

## 5. 파일 저장소 (모두 비공개)

| 보관함 | 파일 위치 | 올리기 | 듣기 |
| --- | --- | --- | --- |
| `recordings` | `{숙제id}/{학생id}/{회차}.wav` | 학생 본인 폴더에만, 내 반 게시 숙제만. 아직 제출 안 된 파일만 덮어쓰기(다시 녹음), 제출된 녹음은 덮어쓰기 불가 | 본인, 담당 선생님, 원장 |
| `model-audio` | `{숙제id}.wav`(선생님 녹음), `{숙제id}.tts.wav`(자동 음성) | 담당 선생님, 원장 | 담당 선생님, 원장, 그 반 학생(게시된 숙제) |

- WAV 파일만, 20MB까지 (5분 녹음은 약 10MB)
- 재생은 1시간짜리 임시 링크로만

## 6. 남은 예정 사항

2026-12-03 PRD 점검 결정 중 테이블이 필요한 것(결정 2·3·4·5)은 모두 반영함 (`20261203100000_grilling_decisions.sql`).

| 할 일 | 바뀔 곳 | 언제 |
| --- | --- | --- |
| 도장판, 지난 녹음 비교 듣기 | 기존 `submissions`로 계산 가능, 새 테이블 없음 | M2·M4 화면 |
| "검토 중" 표시 | 화면에서 실시간 표시, 테이블 변경 없음 (필요하면 그때 추가) | M4 |

## 함수: can_edit_assignment(숙제id)
이 숙제를 고칠 수 있는 사람인지 (원장 또는 그 반 선생님). 숙제 쓰기 규칙과 같은 기준. 자동 예시 음성 서버 함수가 씀.
