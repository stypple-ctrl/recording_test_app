-- TC-01 숙제 글 길이를 서버에서도 제한 (화면 제한을 건너뛰고 보내는 것 방지, M3 AI 분석 비용 보호)
-- 화면과 같은 값: 제목 80자, 문장·질문 3000자
alter table public.assignments
  add constraint assignments_title_len check (char_length(title) <= 80),
  add constraint assignments_text_len check (char_length(reference_text) <= 3000 and char_length(prompt_question) <= 3000);
