// M1 권한(RLS)·제출 규칙 자동 테스트.  실행: node --test tests/
// 가짜 데이터만 사용. 서버 키는 .env 의 SUPABASE_SECRET_KEY 에서 읽음(커밋 안 됨).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/config.js';

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const SECRET = env.SUPABASE_SECRET_KEY;
assert.ok(SECRET, '.env 에 SUPABASE_SECRET_KEY 필요');

// ── 고정 ID 시드 (seed.mjs 와 같은 값) ──
export const ID = {
  classA: '00000000-0000-4000-a000-00000000000a',
  classB: '00000000-0000-4000-a000-00000000000b',
  asgA: '00000000-0000-4000-b000-00000000000a',
  asgADraft: '00000000-0000-4000-b000-0000000000ad',
  asgB: '00000000-0000-4000-b000-00000000000b',
};
const stu = (n) => `00000000-0000-4000-c000-${String(n).padStart(12, '0')}`; // 1~5 A반, 6~10 B반
const USERS = {
  admin: { role: 'admin', name: '테스트 원장' },
  teacherA: { role: 'teacher', name: '테스트 선생님A' },
  teacherB: { role: 'teacher', name: '테스트 선생님B' },
  stuA1: { role: 'student', name: '가짜학생1', student: stu(1) },
  stuA2: { role: 'student', name: '가짜학생2', student: stu(2) },
  stuB1: { role: 'student', name: '가짜학생6', student: stu(6) },
};

const PASSWORD = randomBytes(18).toString('base64url');
const svc = { apikey: SECRET, Authorization: `Bearer ${SECRET}` };

async function api(path, { method = 'GET', headers = {}, body, raw } = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const upsert = (table, rows, onConflict = 'id') => api(`/rest/v1/${table}?on_conflict=${onConflict}`, {
  method: 'POST', headers: { ...svc, Prefer: 'resolution=merge-duplicates,return=representation' }, body: rows,
});

async function ensureUser(key) {
  const email = `${key.toLowerCase()}@test.speakingbox.example.com`;
  let r = await api('/auth/v1/admin/users', { method: 'POST', headers: svc,
    body: { email, password: PASSWORD, email_confirm: true } });
  if (r.status >= 400) {
    const list = await api('/auth/v1/admin/users?per_page=200', { headers: svc });
    const u = list.data.users.find((x) => x.email === email);
    assert.ok(u, `테스트 계정 생성 실패: ${email} ${JSON.stringify(r.data)}`);
    r = await api(`/auth/v1/admin/users/${u.id}`, { method: 'PUT', headers: svc, body: { password: PASSWORD } });
  }
  return { email, userId: r.data.id };
}

const tok = {};
const as = (who) => ({ apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${tok[who]}` });
const anon = { apikey: SUPABASE_ANON_KEY };
const rows = async (who, q) => {
  const r = await api(`/rest/v1/${q}`, { headers: who === 'anon' ? anon : as(who) });
  return r;
};
const rpc = (who, fn, body) => api(`/rest/v1/rpc/${fn}`, { method: 'POST', headers: as(who), body });
const wav = () => {
  const b = Buffer.alloc(44 + 3200); // 0.1초 무음 16kHz mono
  b.write('RIFF', 0); b.writeUInt32LE(36 + 3200, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(3200, 40);
  return b;
};
const upload = (who, path) => api(`/storage/v1/object/recordings/${path}`, {
  method: 'POST', headers: { ...as(who), 'Content-Type': 'audio/wav' }, raw: wav(),
});

before(async () => {
  const prof = {};
  for (const [key, u] of Object.entries(USERS)) {
    const { email, userId } = await ensureUser(key);
    const p = await upsert('profiles', [{ user_id: userId, role: u.role, name: u.name }], 'user_id');
    assert.ok(p.status < 300, JSON.stringify(p.data));
    prof[key] = p.data[0].id;
    const t = await api('/auth/v1/token?grant_type=password', { method: 'POST', headers: anon,
      body: { email, password: PASSWORD } });
    assert.ok(t.data.access_token, JSON.stringify(t.data));
    tok[key] = t.data.access_token;
  }
  const day = 86400e3;
  let r = await upsert('classes', [
    { id: ID.classA, name: '테스트반 A', homeroom_teacher_id: prof.teacherA },
    { id: ID.classB, name: '테스트반 B', homeroom_teacher_id: prof.teacherB },
  ]);
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const students = Array.from({ length: 10 }, (_, i) => ({
    id: stu(i + 1), name: `가짜학생${i + 1}`, grade: '초3', class_id: i < 5 ? ID.classA : ID.classB,
    consent_status: i === 1 ? 'pending' : 'agreed', profile_id: null,
  }));
  for (const k of ['stuA1', 'stuA2', 'stuB1']) students.find((s) => s.id === USERS[k].student).profile_id = prof[k];
  r = await upsert('students', students);
  assert.ok(r.status < 300, JSON.stringify(r.data));
  r = await upsert('assignments', [
    { id: ID.asgA, class_id: ID.classA, title: '테스트 숙제 A', type: 'reading', status: 'published', due_at: new Date(Date.now() + 7 * day) },
    { id: ID.asgADraft, class_id: ID.classA, title: '임시저장 숙제', type: 'reading', status: 'draft', due_at: new Date(Date.now() + 7 * day) },
    { id: ID.asgB, class_id: ID.classB, title: '테스트 숙제 B', type: 'reading', status: 'published', due_at: new Date(Date.now() + 7 * day) },
  ]);
  assert.ok(r.status < 300, JSON.stringify(r.data));
});

// 매 실행마다 새 숙제를 만들어 제출 횟수 테스트가 반복 가능하게 함
async function freshAssignment(classId, { dueInDays = 7, lateInDays, maxAttempts = 3 } = {}) {
  const day = 86400e3;
  const id = randomUUID();
  const r = await upsert('assignments', [{
    id, class_id: classId, title: `테스트 제출 ${id.slice(0, 8)}`, type: 'reading', status: 'published',
    due_at: new Date(Date.now() + dueInDays * day),
    late_until: lateInDays === undefined ? null : new Date(Date.now() + lateInDays * day),
    max_attempts: maxAttempts,
  }]);
  assert.ok(r.status < 300, JSON.stringify(r.data));
  return id;
}
async function submit(who, asg, n) {
  const sid = USERS[who].student;
  await upload(who, `${asg}/${sid}/${n}.wav`);
  return rpc(who, 'submit_attempt', { p_assignment_id: asg, p_source: 'record', p_duration_sec: 10 });
}

const COLS = 'select=id,name,class_id';

test('학생 A는 자기 학생 정보만 보이고, 학생 B 정보는 안 보임', async () => {
  const r = await rows('stuA1', `students?${COLS}`);
  assert.deepEqual(r.data.map((s) => s.id), [USERS.stuA1.student]);
  const b = await rows('stuA1', `students?${COLS}&id=eq.${USERS.stuB1.student}`);
  assert.deepEqual(b.data, []);
});

test('학생은 자기 반의 게시된 숙제만 봄 (임시저장·다른 반 숙제 안 보임)', async () => {
  const r = await rows('stuA1', `assignments?select=id,class_id,status`);
  assert.ok(r.data.length > 0);
  assert.ok(r.data.every((a) => a.class_id === ID.classA && a.status === 'published'));
  assert.ok(!r.data.some((a) => a.id === ID.asgADraft));
});

test('선생님 A는 A반만, 선생님 B는 B반만 봄', async () => {
  const a = await rows('teacherA', `students?${COLS}`);
  assert.equal(a.data.length, 5);
  assert.ok(a.data.every((s) => s.class_id === ID.classA));
  const aClasses = await rows('teacherA', 'classes?select=id');
  assert.deepEqual(aClasses.data.map((c) => c.id), [ID.classA]);
  const b = await rows('teacherB', `students?${COLS}&class_id=eq.${ID.classA}`);
  assert.deepEqual(b.data, []);
});

test('원장은 학생 10명 전부 봄', async () => {
  const r = await rows('admin', `students?${COLS}&class_id=in.(${ID.classA},${ID.classB})`);
  assert.equal(r.data.length, 10);
});

test('PIN 암호는 원장도 API로 못 읽음', async () => {
  const r = await rows('admin', 'students?select=pin_hash');
  assert.ok(r.status >= 400, `막혀야 함: ${r.status}`);
});

test('로그인 안 한 사람은 아무것도 못 봄', async () => {
  for (const t of ['students?select=id', 'classes?select=id', 'assignments?select=id', 'profiles?select=id']) {
    const r = await rows('anon', t);
    assert.ok(r.status >= 400 || (Array.isArray(r.data) && r.data.length === 0), `${t} → ${r.status}`);
  }
});

test('학생은 제출 기록을 직접 못 만듦 (제출 함수로만)', async () => {
  const r = await api('/rest/v1/submissions', { method: 'POST', headers: as('stuA1'), body: {
    assignment_id: ID.asgA, student_id: USERS.stuA1.student, attempt_no: 99, audio_path: 'x', source: 'record' } });
  assert.ok(r.status >= 400, `막혀야 함: ${r.status}`);
});

test('제출: 정상 제출 → 최대 3회 → 4번째는 서버가 거부', async () => {
  const asg = await freshAssignment(ID.classA);
  for (let n = 1; n <= 3; n++) {
    const r = await submit('stuA1', asg, n);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.attempt_no, n);
    assert.equal(r.data.is_latest, true);
    assert.equal(r.data.is_late, false);
  }
  const latest = await rows('stuA1', `submissions?select=attempt_no&assignment_id=eq.${asg}&is_latest=eq.true`);
  assert.deepEqual(latest.data, [{ attempt_no: 3 }]);
  const over = await submit('stuA1', asg, 4);
  assert.match(JSON.stringify(over.data), /no_attempts_left/);
});

test('제출: 녹음 파일 없이 제출하면 거부', async () => {
  const asg = await freshAssignment(ID.classA);
  const r = await rpc('stuA1', 'submit_attempt', { p_assignment_id: asg, p_source: 'record' });
  assert.match(JSON.stringify(r.data), /audio_missing/);
});

test('제출: 학부모 동의 안 한 학생은 거부', async () => {
  const r = await rpc('stuA2', 'submit_attempt', { p_assignment_id: ID.asgA, p_source: 'record' });
  assert.match(JSON.stringify(r.data), /consent_required/);
});

test('제출: 마감 지났지만 지각 허용 기간 안이면 "지각"으로 받음, 기간 지나면 거부', async () => {
  const late = await freshAssignment(ID.classA, { dueInDays: -1 });
  const r = await submit('stuA1', late, 1);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.is_late, true);
  const closed = await freshAssignment(ID.classA, { dueInDays: -5, lateInDays: -1 });
  const c = await submit('stuA1', closed, 1);
  assert.match(JSON.stringify(c.data), /deadline_passed/);
});

test('제출: 다른 반 숙제에는 제출 못 함', async () => {
  const r = await rpc('stuA1', 'submit_attempt', { p_assignment_id: ID.asgB, p_source: 'record' });
  assert.match(JSON.stringify(r.data), /assignment_not_found/);
});

test('녹음 보관함: 남의 폴더에 못 올리고, 남의 녹음 못 들음', async () => {
  const asg = await freshAssignment(ID.classA);
  const bad = await upload('stuA1', `${asg}/${stu(3)}/1.wav`);
  assert.ok(bad.status >= 400, `막혀야 함: ${bad.status}`);
  assert.equal((await submit('stuA1', asg, 1)).status, 200);
  const path = `${asg}/${USERS.stuA1.student}/1.wav`;
  const sign = (who) => api(`/storage/v1/object/sign/recordings/${path}`, {
    method: 'POST', headers: as(who), body: { expiresIn: 3600 } });
  assert.equal((await sign('stuA1')).status, 200, '본인은 들을 수 있어야 함');
  assert.equal((await sign('teacherA')).status, 200, '담당 선생님은 들을 수 있어야 함');
  assert.ok((await sign('stuB1')).status >= 400, '다른 학생은 못 들어야 함');
  assert.ok((await sign('teacherB')).status >= 400, '다른 반 선생님은 못 들어야 함');
});

test('피드백: 승인 전엔 학생에게 안 보이고, 승인 후엔 선생님 메모 빼고 보임', async () => {
  const asg = await freshAssignment(ID.classA);
  const s = await submit('stuA1', asg, 1);
  const subId = s.data.id;
  const draft = { praise: '잘했어요', teacher_note: '선생님만 보는 메모' };
  let r = await upsert('feedbacks', [{ submission_id: subId, ai_draft: draft, final: draft, stars: 2 }], 'submission_id');
  assert.ok(r.status < 300, JSON.stringify(r.data));
  assert.ok((await rows('stuA1', 'feedbacks?select=id')).status >= 400
    || (await rows('stuA1', 'feedbacks?select=id')).data.length === 0, '학생은 피드백 표를 직접 못 읽음');
  let mine = await rpc('stuA1', 'student_feedbacks', {});
  assert.ok(!mine.data.some((f) => f.submission_id === subId), '승인 전엔 안 보여야 함');
  assert.equal((await rows('teacherB', `feedbacks?select=id&submission_id=eq.${subId}`)).data.length, 0);
  r = await api(`/rest/v1/feedbacks?submission_id=eq.${subId}`, { method: 'PATCH',
    headers: { ...as('teacherA'), Prefer: 'return=representation' }, body: { status: 'approved', approved_at: new Date() } });
  assert.equal(r.data.length, 1, '담당 선생님은 승인 가능');
  mine = await rpc('stuA1', 'student_feedbacks', {});
  const f = mine.data.find((x) => x.submission_id === subId);
  assert.equal(f.final.praise, '잘했어요');
  assert.equal(f.final.teacher_note, undefined);
});

test('다시 녹음 요청: 마감 지나도 기회 +1, 3일 열림, 지각 아님', async () => {
  const asg = await freshAssignment(ID.classA, { dueInDays: -5, lateInDays: -1 });
  assert.match(JSON.stringify((await submit('stuA1', asg, 1)).data), /deadline_passed/);
  const g = await api('/rest/v1/extra_attempts', { method: 'POST', headers: as('teacherA'), body: {
    assignment_id: asg, student_id: USERS.stuA1.student, reason: 'redo_request' } });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  const r = await submit('stuA1', asg, 1);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.is_late, false);
  const b = await api('/rest/v1/extra_attempts', { method: 'POST', headers: as('teacherB'), body: {
    assignment_id: asg, student_id: USERS.stuA1.student, reason: 'redo_request' } });
  assert.ok(b.status >= 400, `다른 반 선생님은 막혀야 함: ${b.status}`);
});

test('받아쓰기: 선생님은 수정본만 고칠 수 있고 점수는 못 고침', async () => {
  const asg = await freshAssignment(ID.classA);
  const s = await submit('stuA1', asg, 1);
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.ok((await upsert('analyses', [{ submission_id: s.data.id, transcript: 'I goes', accuracy: 80 }])).status < 300);
  const q = `/rest/v1/analyses?submission_id=eq.${s.data.id}`;
  const ok = await api(q, { method: 'PATCH', headers: as('teacherA'), body: { transcript_edited: 'I go' } });
  assert.ok(ok.status < 300, JSON.stringify(ok.data));
  const bad = await api(q, { method: 'PATCH', headers: as('teacherA'), body: { accuracy: 100 } });
  assert.ok(bad.status >= 400, `점수 수정은 막혀야 함: ${bad.status}`);
  const other = await api(q, { method: 'PATCH', headers: { ...as('teacherB'), Prefer: 'return=representation' }, body: { transcript_edited: 'x' } });
  assert.deepEqual(other.data, [], '다른 반 선생님은 못 고침');
});

// ── ST-01 학생 로그인 (반 코드 → 이름 고르기 → PIN) ──
const fn = (body) => api('/functions/v1/student-login', { method: 'POST', headers: anon, body });
const classCode = async (id) => (await api(`/rest/v1/classes?select=class_code&id=eq.${id}`, { headers: svc })).data[0].class_code;

test('PIN 정하기는 원장만 가능, 4자리 숫자만', async () => {
  assert.equal((await rpc('admin', 'set_student_pin', { p_student_id: stu(4), p_pin: '1234' })).status, 204);
  assert.match(JSON.stringify((await rpc('teacherA', 'set_student_pin', { p_student_id: stu(4), p_pin: '1234' })).data), /admin_only/);
  assert.match(JSON.stringify((await rpc('admin', 'set_student_pin', { p_student_id: stu(4), p_pin: '12a4' })).data), /pin_must_be_4_digits/);
});

test('반 코드로 이름 목록을 받음, 틀린 코드는 거부, DB 함수 직접 호출은 막힘', async () => {
  const r = await fn({ action: 'roster', class_code: (await classCode(ID.classA)).toLowerCase() });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  assert.equal(r.data.students.length, 5);
  assert.ok(r.data.students.some((s) => s.name === '가짜학생4'));
  assert.equal((await fn({ action: 'roster', class_code: 'ZZZZZ9' })).data.reason, 'bad_code');
  const direct = await api('/rest/v1/rpc/class_roster', { method: 'POST', headers: anon, body: { p_class_code: 'X' } });
  assert.ok(direct.status >= 400, `막혀야 함: ${direct.status}`);
});

test('맞는 PIN이면 로그인되고, 로그인한 학생은 자기 정보만 봄', async () => {
  await rpc('admin', 'set_student_pin', { p_student_id: stu(4), p_pin: '1234' });
  const r = await fn({ action: 'login', class_code: await classCode(ID.classA), student_id: stu(4), pin: '1234' });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  assert.ok(r.data.session.refresh_token);
  const me = await api(`/rest/v1/students?select=id,name`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${r.data.session.access_token}` } });
  assert.deepEqual(me.data, [{ id: stu(4), name: '가짜학생4' }]);
  const again = await fn({ action: 'login', class_code: await classCode(ID.classA), student_id: stu(4), pin: '1234' });
  assert.equal(again.data.ok, true, '두 번째 로그인도 됨 (같은 계정 재사용)');
});

test('PIN 5번 틀리면 10분 잠김 (맞는 PIN도 거부), 다른 반 코드로는 로그인 안 됨', async () => {
  await rpc('admin', 'set_student_pin', { p_student_id: stu(5), p_pin: '5555' });
  const code = await classCode(ID.classA);
  for (let i = 1; i <= 4; i++) {
    const r = await fn({ action: 'login', class_code: code, student_id: stu(5), pin: '0000' });
    assert.deepEqual([r.data.reason, r.data.tries_left], ['wrong_pin', 5 - i]);
  }
  assert.equal((await fn({ action: 'login', class_code: code, student_id: stu(5), pin: '0000' })).data.reason, 'locked');
  assert.equal((await fn({ action: 'login', class_code: code, student_id: stu(5), pin: '5555' })).data.reason, 'locked');
  await rpc('admin', 'set_student_pin', { p_student_id: stu(5), p_pin: '5555' }); // 원장이 풀어 줌
  const wrongClass = await fn({ action: 'login', class_code: await classCode(ID.classB), student_id: stu(5), pin: '5555' });
  assert.equal(wrongClass.data.reason, 'not_found');
});
