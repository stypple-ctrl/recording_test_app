// TC-01 숙제 일괄 등록: 엑셀(CSV) 한 줄 = 숙제 하나. 화면과 분리한 확인 규칙 (tests/csv.test.mjs에서 시험)
// 서버도 같은 규칙(반 권한, 글 길이)을 다시 확인하고, 한 줄이라도 안 되면 전부 거절함.

export const HW_HEADERS = {
  반: 'class', 제목: 'title', 종류: 'type', 유형: 'type',
  '문장또는질문': 'text', 문장: 'text', 질문: 'text', 내용: 'text',
  마감: 'due', 마감일: 'due', 마감일시: 'due',
  '최소길이(초)': 'min_sec', 최소길이: 'min_sec', '최대길이(초)': 'max_sec', 최대길이: 'max_sec',
  제출횟수: 'max_attempts',
};
export const MAX_ROWS = 200;
const TYPES = { 따라읽기: 'reading', 낭독: 'reading', 자유말하기: 'free_talk' };
const DEFAULT_TIME = [21, 0]; // ponytail: 마감 시각을 안 쓰면 저녁 9시

// "2026-12-10 21:00", "2026/12/10", "2026. 12. 10 21:00", 엑셀 모양 "2026-12-10 21:00:00"·"2026-12-10 오후 9:00"·"9:00 PM"
// → Date (로컬 시각) 또는 null
export function parseDue(s) {
  const m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?(?:\s+(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(AM|PM))?)?$/i.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  let [hh, mm] = m[5] ? [+m[5], +m[6]] : DEFAULT_TIME;
  const ap = (m[4] ?? m[7] ?? '').toUpperCase();
  if (ap) {
    if (hh < 1 || hh > 12) return null;
    hh = (hh % 12) + (ap === '오후' || ap === 'PM' ? 12 : 0);
  }
  const date = new Date(y, mo - 1, d, hh, mm);
  return date.getMonth() === mo - 1 && date.getDate() === d && hh < 24 && mm < 60 ? date : null;
}

const int = (v, def) => (v === '' || v === undefined ? def : /^\d+$/.test(v) ? Number(v) : NaN);

// rows·lines: readCsvFile 결과(lines = 엑셀 줄 번호), classes: [{id, name}] (내가 낼 수 있는 반), defaults: { min_sec, max_sec, max_attempts }
// → [{ row: 엑셀 줄 번호, body?: 저장할 숙제, errors: ['class', ...] }]
export function checkHomeworkRows(rows, classes, defaults, now = new Date(), lines = []) {
  const byName = new Map(classes.map((c) => [c.name.replace(/\s/g, ''), c.id]));
  return rows.map((r, i) => {
    const errors = [];
    const classId = byName.get((r.class ?? '').replace(/\s/g, ''));
    if (!classId) errors.push('class');
    const title = r.title ?? '';
    if (!title || title.length > 80) errors.push('title');
    const type = r.type ? TYPES[r.type.replace(/\s/g, '')] : 'reading';
    if (!type) errors.push('type');
    const text = r.text ?? '';
    if (!text || text.length > 3000) errors.push('text');
    const due = parseDue(r.due ?? '');
    if (!due) errors.push('due'); else if (due < now) errors.push('pastDue');
    const min = int(r.min_sec, defaults.min_sec); const max = int(r.max_sec, defaults.max_sec);
    const tries = int(r.max_attempts, defaults.max_attempts);
    if (!(min >= 0 && min <= 299) || !(max >= 10 && max <= 300) || !(min < max)) errors.push('length');
    if (!(tries >= 1 && tries <= 10)) errors.push('attempts');
    const body = errors.length ? null : {
      class_id: classId, title, type, status: 'draft', due_at: due.toISOString(),
      min_sec: min, max_sec: max, max_attempts: tries,
      reference_text: type === 'reading' ? text : null, prompt_question: type === 'free_talk' ? text : null,
    };
    return { row: lines[i] ?? i + 2, title, className: r.class ?? '', body, errors }; // 엑셀 1번 줄은 칸 이름
  });
}

// 같은 반·제목·마감의 숙제가 이미 있거나(existing: [{class_id, title, due_at}]) 파일 안에 두 번 있으면 'dup'
// → 같은 파일을 두 번 올리거나, 인터넷이 끊겨 저장을 다시 눌러도 숙제가 두 개씩 생기지 않음
export function markDuplicates(checked, existing) {
  const key = (x) => `${x.class_id}|${x.title}|${new Date(x.due_at).getTime()}`;
  const seen = new Set(existing.map(key));
  for (const x of checked) {
    if (!x.body) continue;
    const k = key(x.body);
    if (seen.has(k)) { x.errors.push('dup'); x.body = null; } else seen.add(k);
  }
  return checked;
}
