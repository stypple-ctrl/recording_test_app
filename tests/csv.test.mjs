// CSV 읽기 확인 (엑셀이 만드는 따옴표·줄바꿈 모양)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, csvRows, csvCell } from '../src/csv.js';

test('CSV: 따옴표 안 쉼표, 따옴표 두 번, CRLF, 빈 줄', () => {
  const text = '이름,학교\r\n"김, 철수","가나""초"\r\n\r\n이영희,다라초';
  assert.deepEqual(parseCsv(text), [['이름', '학교'], ['김, 철수', '가나"초'], [''], ['이영희', '다라초']]);
});

test('CSV: 빈 줄을 빼도 엑셀 줄 번호 유지, 같은 뜻 칸 둘이면 빈칸 아닌 값, 양식 값 따옴표', () => {
  const H = { 반: 'class', 문장: 'text', 질문: 'text' };
  const out = csvRows('\uFEFF반,문장,질문\r\n초3 Apple,Hi.,\r\n,,\r\n초3 Apple,,What?\r\n', H);
  assert.deepEqual(out.keys, ['class', 'text', 'text']);
  assert.deepEqual(out.rows, [{ class: '초3 Apple', text: 'Hi.' }, { class: '초3 Apple', text: 'What?' }]);
  assert.deepEqual(out.lines, [2, 4]);
  assert.equal(csvCell('초3, Apple'), '"초3, Apple"');
  assert.deepEqual(parseCsv(csvCell('a "b", c')), [['a "b", c']]);
});

test('숙제 일괄 등록: 정상 줄은 임시저장 숙제로, 틀린 줄은 이유와 함께', async () => {
  const { checkHomeworkRows, parseDue } = await import('../src/teacher/hw-csv.js');
  const classes = [{ id: 'c1', name: '초3 Apple' }];
  const now = new Date(2026, 11, 3, 12, 0);
  const out = checkHomeworkRows([
    { class: '초3Apple', title: 'Unit 5', type: '', text: 'I like books.', due: '2026-12-10' },
    { class: '초3 Apple', title: 'Talk', type: '자유 말하기', text: 'What?', due: '2026/12/10 18:30', min_sec: '10', max_sec: '120', max_attempts: '2' },
    { class: '초5 Cherry', title: '', type: '노래', text: '', due: '2026-12-01', min_sec: '50', max_sec: '20', max_attempts: '0' },
    { class: '초3 Apple', title: 'x', text: 'y', due: '12/10' },
  ], classes, { min_sec: 5, max_sec: 300, max_attempts: 3 }, now);
  assert.equal(out[0].row, 2);
  assert.deepEqual(out[0].errors, []);
  assert.equal(out[0].body.type, 'reading');
  assert.equal(out[0].body.status, 'draft');
  assert.equal(out[0].body.reference_text, 'I like books.');
  assert.equal(new Date(out[0].body.due_at).getHours(), 21, '시각 없으면 저녁 9시');
  assert.equal(out[1].body.prompt_question, 'What?');
  assert.equal(out[1].body.reference_text, null);
  assert.deepEqual([out[1].body.min_sec, out[1].body.max_sec, out[1].body.max_attempts], [10, 120, 2]);
  assert.deepEqual(out[2].errors, ['class', 'title', 'type', 'text', 'pastDue', 'length', 'attempts']);
  assert.equal(out[2].body, null);
  assert.deepEqual(out[3].errors, ['due']);
  assert.equal(parseDue('2026-02-30'), null, '없는 날짜');
  assert.equal(parseDue('2026. 12. 10 21:00').getDate(), 10);
  const hm = (x) => { const d = parseDue(x); return d && [d.getHours(), d.getMinutes()]; };
  assert.deepEqual(hm('2026-12-10 21:00:00'), [21, 0], '엑셀: 초 붙은 시각');
  assert.deepEqual(hm('2026-12-10 오후 9:30'), [21, 30]);
  assert.deepEqual(hm('2026-12-10 오전 12:00'), [0, 0]);
  assert.deepEqual(hm('2026-12-10 9:00 PM'), [21, 0]);
  assert.equal(parseDue('2026-12-10 오후 13:00'), null, '오후 13시는 없음');
});

test('숙제 일괄 등록: 이미 있는 숙제·파일 안 중복은 "이미 있음"으로 막음', async () => {
  const { checkHomeworkRows, markDuplicates } = await import('../src/teacher/hw-csv.js');
  const classes = [{ id: 'c1', name: '초3 Apple' }];
  const now = new Date(2026, 11, 3, 12, 0);
  const row = { class: '초3 Apple', title: 'Unit 5', text: 'Hi.', due: '2026-12-10 21:00' };
  const out = checkHomeworkRows([row, { ...row }, { ...row, title: 'Unit 6' }, { ...row, title: 'Unit 7' }], classes,
    { min_sec: 5, max_sec: 300, max_attempts: 3 }, now);
  markDuplicates(out, [{ class_id: 'c1', title: 'Unit 7', due_at: new Date(2026, 11, 10, 21, 0).toISOString() }]);
  assert.deepEqual(out.map((x) => x.errors), [[], ['dup'], [], ['dup']]);
  assert.equal(out[1].body, null);
});
