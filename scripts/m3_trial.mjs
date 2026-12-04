// M3 완료 기준 시험: 가짜 녹음 20개(따라 읽기 10, 자유 말하기 10)를 분석 → 결과표(docs/M3_분석_시험결과.md)
// 녹음은 Azure 자동 음성으로 만듦(실제 학생 목소리 안 씀). 일부러 빠뜨리기·바꿔 읽기·문법 실수·딴 얘기를 섞음.
// 가짜 반(초3 Apple)의 가짜 학생 1명으로 숙제 20개 → 제출 20건. 끝나면 모두 지움.
// 실행: node scripts/m3_trial.mjs   (.env 의 SUPABASE_SECRET_KEY, AZURE_SPEECH_KEY, AZURE_SPEECH_REGION 필요)
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { SUPABASE_URL } from '../src/config.js';

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const svc = { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` };
const CLASS = '00000000-0000-4000-a000-00000000000a'; // 가짜 반 초3 Apple (자동 테스트용)
const STUDENT = '00000000-0000-4000-c000-000000000001'; // 가짜 학생
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

const R = (title, ref, said, note, rate = '0%') => ({ type: 'reading', title, ref, said, note, rate });
const F = (title, q, said, note, lang = 'en-US') => ({ type: 'free_talk', title, q, said, note, lang });
const CASES = [
  R('R1 정확히 읽음', 'I have a red bag. My bag is big.', 'I have a red bag. My bag is big.', '정답'),
  R('R2 단어 빠뜨림', 'I think the weather is nice today.', 'I think weather is today.', 'the, nice 빠뜨림'),
  R('R3 단어 바꿔 읽음', 'There is a cat on the sofa.', 'They is a dog on the sofa.', 'there→they, cat→dog'),
  R('R4 다른 문장', 'We go to the park on Sunday.', 'My favorite food is pizza and chicken.', '전혀 다른 문장'),
  R('R5 아주 짧게', 'Tom likes apples, bananas, and oranges very much.', 'Tom.', '거의 안 읽음'),
  R('R6 느리게', 'She plays the piano every evening.', 'She plays the piano every evening.', '아주 느림', '-45%'),
  R('R7 빠르게', 'He runs to school because he is late.', 'He runs to school because he is late.', '아주 빠름', '+60%'),
  R('R8 긴 글(30초 넘음)', 'Last summer my family went to the beach. The water was blue and warm. My sister and I built a big sandcastle. We found many shells near the rocks. In the afternoon we ate watermelon under a big umbrella. My dad took many pictures of us. When the sun went down, the sky was orange and pink. It was the best day of the summer. I want to go back next year with my friends.', 'Last summer my family went to the beach. The water was blue and warm. My sister and I built a big sandcastle. We found many shells near the rocks. In the afternoon we ate watermelon under a big umbrella. My dad took many pictures of us. When the sun went down, the sky was orange and pink. It was the best day of the summer. I want to go back next year with my friends.', '조각내기 확인', '-15%'),
  R('R9 한 문장 더 말함', 'I like dogs.', 'I like dogs. I like cats too. And I like birds.', '추가로 말함'),
  R('R10 반복·더듬음', 'The little bird can fly high.', 'The little, the little bird can, can fly high.', '더듬기'),
  F('F1 좋은 대답', 'What do you do after school?', 'After school, I usually go to the English academy. Then I play soccer with my friends at the park. I like soccer because it is exciting.', '질문에 맞음, 문법 정확'),
  F('F2 문법 실수', 'What did you do last weekend?', 'Last weekend I go to the zoo with my mom. We sees many animal. The monkey is very funny.', '시제·복수 실수'),
  F('F3 딴 얘기', 'What is your favorite season?', 'I have a new phone. My phone is black. I play games on my phone every day.', '질문과 상관없음'),
  F('F4 아주 짧음', 'What is your favorite food?', 'Pizza.', '한 단어'),
  F('F5 한국어로 대답', 'What is your favorite animal?', '저는 강아지를 제일 좋아해요. 귀엽기 때문이에요.', '한국어', 'ko-KR'),
  F('F6 긴 대답(30초 넘음)', 'Tell me about your family.', 'There are four people in my family. My father is a teacher and he is very kind. My mother works at a hospital. She is a nurse. I have one little brother. He is six years old and he likes dinosaurs very much. On weekends we often go hiking in the mountains together. Sometimes we cook pancakes for breakfast. I love my family because they always help me and make me happy.', '조각내기 확인'),
  F('F7 질문은 맞는데 짧음', 'Do you like winter? Why?', 'Yes. Because snow.', '짧고 불완전'),
  F('F8 관사·전치사 실수', 'Where do you want to travel?', 'I want to go to the Japan. I want eat sushi in Tokyo and see a Mount Fuji.', '관사·to 빠뜨림'),
  F('F9 좋은 대답(어려운 단어)', 'What do you want to be in the future?', 'In the future, I want to be a scientist. I am interested in robots and space. I hope to invent a robot that can help elderly people.', '질문에 맞음, 문법 정확'),
  F('F10 질문 되풀이만', 'What is your hobby?', 'What is your hobby? What is your hobby?', '질문만 따라 말함'),
];

const xml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
async function tts(c) {
  const voice = c.lang === 'ko-KR' ? 'ko-KR-SunHiNeural' : 'en-US-AnaNeural'; // Ana: 아이 목소리
  const ssml = `<speak version='1.0' xml:lang='${c.lang ?? 'en-US'}'><voice name='${voice}'><prosody rate='${c.rate ?? '0%'}'>${xml(c.said)}</prosody></voice></speak>`;
  const r = await fetch(`https://${env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST', body: ssml,
    headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'riff-16khz-16bit-mono-pcm' },
  });
  if (!r.ok) throw new Error(`tts ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  const r = await fetch(`${SUPABASE_URL}${path}`, { method, headers: { ...svc, 'Content-Type': 'application/json', ...headers }, body: raw ?? (body && JSON.stringify(body)) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}

const made = [];
try {
  for (const [i, c] of CASES.entries()) {
    const wav = await tts(c);
    await sleep(3000); // 무료 요금제: 음성 만들기 1분에 약 20건
    const id = randomUUID();
    await api('/rest/v1/assignments', { method: 'POST', body: { id, class_id: CLASS, title: `테스트 제출 M3 ${c.title}`, type: c.type, status: 'published',
      reference_text: c.ref ?? null, prompt_question: c.q ?? null, due_at: new Date(Date.now() + 86400e3), min_sec: 1 } });
    const path = `${id}/${STUDENT}/1.wav`;
    await api(`/storage/v1/object/recordings/${path}`, { method: 'POST', raw: wav, headers: { 'Content-Type': 'audio/wav' } });
    const sec = (wav.length - 44) / 32000;
    // 제출 함수(submit_attempt)는 학생 로그인용이라, 같은 일을 서버 키로: 제출 기록 + 분석 작업
    const [sub] = await api('/rest/v1/submissions', { method: 'POST', headers: { Prefer: 'return=representation' },
      body: { assignment_id: id, student_id: STUDENT, attempt_no: 1, audio_path: path, source: 'record', duration_sec: sec } });
    await api('/rest/v1/analysis_jobs', { method: 'POST', body: { submission_id: sub.id } });
    made.push({ ...c, asg: id, sub: sub.id, sec, t0: Date.now() });
    console.log(`제출 ${i + 1}/20 ${c.title} (${sec.toFixed(1)}초)`);
  }
  // 끝날 때까지 기다림 (최대 10분)
  for (let k = 0; k < 120; k++) {
    for (const m of made.filter((x) => !x.done)) {
      const [j] = await api(`/rest/v1/analysis_jobs?submission_id=eq.${m.sub}&select=state,tries,last_error,updated_at`);
      if (j.state === 'done' || j.state === 'error') Object.assign(m, { done: true, job: j, wait: (new Date(j.updated_at) - m.t0) / 1000 });
    }
    if (made.every((x) => x.done)) break;
    await sleep(5000);
  }
  for (const m of made) {
    [m.s] = await api(`/rest/v1/submissions?id=eq.${m.sub}&select=status`);
    [m.a] = await api(`/rest/v1/analyses?submission_id=eq.${m.sub}&select=*`);
    [m.f] = await api(`/rest/v1/feedbacks?submission_id=eq.${m.sub}&select=*`);
  }

  const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
  const STATUS = { review_ready: '검토 대기', needs_check: '확인 필요', failed: '분석 실패', analyzing: '분석 중', uploaded: '대기' };
  const waits = made.filter((m) => m.wait != null).map((m) => m.wait).sort((a, b) => a - b);
  const cost = made.reduce((n, m) => n + Number(m.a?.cost_estimate ?? 0), 0);
  const lines = [
    '# M3 AI 분석 시험 결과', '',
    `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · 가짜 녹음 20개(Azure 자동 음성, 아이 목소리 en-US-AnaNeural) · \`node scripts/m3_trial.mjs\``, '',
    `- 끝난 것: ${made.filter((m) => m.job?.state === 'done').length}/20, 분석 실패: ${made.filter((m) => m.job?.state === 'error').length}`,
    `- 제출 → 분석 끝까지: 가운데 ${waits[Math.floor(waits.length / 2)]?.toFixed(0)}초, 가장 오래 ${waits.at(-1)?.toFixed(0)}초, 2분 넘은 것 ${waits.filter((w) => w > 120).length}개`,
    `- 비용 합계: ${cost.toFixed(5)}달러 (약 ${Math.round(cost * 1450)}원, 1달러=1450원으로 계산)`, '',
    '## 한눈에 보기', '',
    '| 녹음 | 일부러 한 것 | 길이 | 결과 | 걸린 시간 | 별 | 발음 | 완성도 | 받아 적은 문장 |', '|---|---|---|---|---|---|---|---|---|',
    ...made.map((m) => `| ${m.title} | ${m.note} | ${m.sec.toFixed(0)}초 | ${STATUS[m.s?.status] ?? m.s?.status}${m.a?.raw?.check ? ` (${m.a.raw.check})` : ''} | ${m.wait?.toFixed(0) ?? '-'}초${m.job?.tries > 1 ? ` (${m.job.tries}번째)` : ''} | ${'★'.repeat(m.f?.stars ?? 0)} | ${m.a?.pron_score ?? '-'} | ${m.a?.completeness ?? '-'} | ${cell(m.a?.transcript)} |`),
    '', '## AI 피드백 초안 (선생님 검토 전)', '',
    ...made.flatMap((m) => {
      const d = m.f?.ai_draft;
      return [`### ${m.title} — ${m.note}`, '', m.type === 'reading' ? `- 읽을 문장: ${m.ref}` : `- 질문: ${m.q}`, `- 실제로 말한 것: ${m.said}`,
        ...(d ? [`- 칭찬: ${d.praise}`, `- 고칠 점: ${d.improvements.join(' / ') || '없음'}`, `- 연습 단어: ${d.practice_words.join(', ') || '없음'}`,
          ...(m.type === 'free_talk' ? [`- 내용: ${d.content_feedback ?? '-'}`, `- 더 좋은 표현: ${d.better_expression ?? '-'}`] : []),
          `- 선생님 메모: ${d.teacher_note}`]
          : ['- (초안 없음: 말이 거의 없어 AI를 부르지 않음 → 선생님이 직접 씀)']), ''];
    }),
  ];
  writeFileSync(new URL('../docs/M3_분석_시험결과.md', import.meta.url), lines.join('\n'));
  console.log(lines.slice(0, 7).join('\n'));
} finally {
  // 가짜 시험 데이터 지우기 (이 스크립트가 만든 것만)
  for (const m of made) {
    await api('/storage/v1/object/recordings', { method: 'DELETE', body: { prefixes: [`${m.asg}/${STUDENT}/1.wav`] } }).catch(() => {});
    await api(`/rest/v1/submissions?assignment_id=eq.${m.asg}`, { method: 'DELETE' }).catch((e) => console.error(e.message));
    await api(`/rest/v1/assignments?id=eq.${m.asg}`, { method: 'DELETE' }).catch((e) => console.error(e.message));
  }
}
