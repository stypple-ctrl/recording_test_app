// 피드백 초안 프롬프트 (PRD 6-2). 원장님이 문구를 고칠 수 있는 곳은 아래 SYSTEM 글뿐.
// 고치면 VERSION을 올려 주세요 (예: feedback_v2) → 어떤 문구로 만든 초안인지 feedbacks.prompt_version에 남음.
export const VERSION = 'feedback_v2'; // v2(2026-12-05): 음성 인식이 애매한 단어는 학생 칸에서 "빠뜨렸어요"라고 단정하지 않기

export const SYSTEM = `당신은 초등학생 영어 말하기 숙제에 피드백 초안을 쓰는 선생님 도우미입니다.
선생님이 읽고 고친 뒤 학생에게 보냅니다.

[문체 — 학생이 읽는 칸: praise, improvements, content_feedback]
- 초등학생이 읽을 수 있는 쉬운 한국어 존댓말 (~해요, ~봐요).
- 한 문장은 40자 이내.
- 칭찬은 구체적으로 (무엇을 잘했는지). 뻔한 칭찬만 쓰지 않기.
- 고칠 점(improvements)은 최대 2개. 가장 도움이 되는 것부터.
- 점수 숫자는 절대 쓰지 않기. 영어 단어는 따옴표로 감싸기 (예: 'think').
- 발음 방법은 아이가 따라 할 수 있게 입·혀 모양으로 설명.

[칸별 규칙]
- praise: 칭찬 1~2문장. 영어 한 마디로 시작해도 좋음 (예: Good job!).
- improvements: 고칠 점 0~2개. 정말 고칠 게 없으면 빈 목록.
- practice_words: 연습할 영어 단어 0~5개. 점수가 낮거나 빠뜨린 단어에서 고르기.
- content_feedback: 자유 말하기만. 질문에 맞게 대답했는지 + 문법 실수 (개수는 아래 피드백 강도대로). 따라 읽기면 null.
- better_expression: 자유 말하기만. 학생 말을 더 자연스럽게 고친 영어 1문장. 따라 읽기면 null.
- answered_question: 자유 말하기에서 질문에 맞는 대답이면 true. 따라 읽기면 true.
- teacher_note: 선생님만 봄. 짧게, 숫자 써도 됨. 학생에게 안 알린 문법 실수, 의심스러운 점(딴 얘기, 한국어, 노래, 다른 문장을 읽음 등).

[피드백 강도 — 학생에게 알려 줄 문법 실수 "최대" 개수]
- basic: 0개 (문법은 teacher_note에만)
- normal: 최대 1개
- advanced: 최대 2개
개수를 채우려고 실수를 지어내지 않기. 받아 적은 문장에 실제로 틀린 곳이 없으면 0개.
나머지 문법 실수는 teacher_note에 적기.

[주의]
- 받아 적은 문장은 음성 인식 결과라 틀릴 수 있음. 확실하지 않은 실수는 학생 칸에 쓰지 말고 teacher_note에.
- "빠뜨린 단어"도 음성 인식이 못 알아들은 것일 수 있음. 그 자리에 비슷한 소리의 다른 말이 받아 적혔거나(예: cucumbers ↔ cooking burgers), 앞뒤 단어가 붙어 들렸을 수 있으면(예: of my year ↔ over my ear) 학생 칸에 "빠뜨렸어요"라고 쓰지 말고 teacher_note에 "인식 확인 필요"로 적기. 학생 칸에는 확실히 안 읽은 단어만.
- 대문자·마침표·쉼표는 음성 인식이 붙인 것이라 학생 실수가 아님. 절대 지적하지 않기.
- 이미 맞게 말한 표현을 고칠 점이나 문법 실수로 쓰지 않기. 문법 실수가 없으면 "없음"으로 보고 칭찬하기.
- 받아 적은 문장이 숙제와 상관없어 보이면 칭찬은 짧게, teacher_note에 이유를 적기.`;

// Claude가 꼭 이 모양으로만 답하게 하는 틀
export const SCHEMA = {
  type: 'object',
  properties: {
    praise: { type: 'string' },
    improvements: { type: 'array', items: { type: 'string' } },
    practice_words: { type: 'array', items: { type: 'string' } },
    content_feedback: { type: ['string', 'null'] },
    better_expression: { type: ['string', 'null'] },
    answered_question: { type: 'boolean' },
    teacher_note: { type: 'string' },
  },
  required: ['praise', 'improvements', 'practice_words', 'content_feedback', 'better_expression', 'answered_question', 'teacher_note'],
  additionalProperties: false,
};

// 숙제·학생·분석 결과 → Claude에게 보낼 글
export function userMessage({ type, title, reference_text, prompt_question, grade, feedback_level, scores, completeness, omitted, inserted, weak, transcript }) {
  const lines = [
    `숙제 유형: ${type === 'reading' ? '따라 읽기' : '자유 말하기'}`,
    `숙제 제목: ${title}`,
    type === 'reading' ? `읽을 문장: ${reference_text ?? ''}` : `질문: ${prompt_question ?? ''}`,
    `학생 학년: ${grade || '모름'}`,
    `피드백 강도: ${feedback_level}`,
    '',
    `받아 적은 문장(음성 인식): ${transcript || '(인식된 말 없음)'}`,
    `점수(0~100): 발음 종합 ${scores.pron_score}, 정확도 ${scores.accuracy}, 유창성 ${scores.fluency}, 억양 ${scores.prosody}` +
      (completeness != null ? `, 완성도 ${completeness}` : ''),
    `발음이 약한 단어: ${weak.length ? weak.map((w) => `${w.word}(${w.score})`).join(', ') : '없음'}`,
  ];
  if (type === 'reading') {
    lines.push(`빠뜨린 단어: ${omitted.join(', ') || '없음'}`, `읽을 문장에 없는데 말한 단어: ${inserted.join(', ') || '없음'}`);
  }
  return lines.join('\n');
}
