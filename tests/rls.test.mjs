// M1 권한(RLS)·제출 규칙 자동 테스트.  실행: node --test tests/
// 가짜 데이터만 사용. 서버 키는 .env 의 SUPABASE_SECRET_KEY 에서 읽음(커밋 안 됨).
import { test, before, after } from 'node:test';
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
  classC: '00000000-0000-4000-a000-00000000000c', // CSV 가져오기 테스트용
};
// 가짜 데이터지만 화면 확인이 헷갈리지 않게 실제 같은 이름을 씀. 진짜 학생과는 ID(00000000-…)와 이메일(@test.speakingbox.example.com)로 구분.
const NAMES = ['김민준', '이서연', '박지호', '최하은', '정도윤', '강서아', '조예준', '윤지우', '장시우', '임수아'];
const CLASS = { A: '초3 Apple', B: '초3 Banana', C: '초5 Cherry' };
const stu = (n) => `00000000-0000-4000-c000-${String(n).padStart(12, '0')}`; // 1~5 A반, 6~10 B반
const USERS = {
  admin: { role: 'admin', name: '이정훈' },
  teacherA: { role: 'teacher', name: '김지현' },
  teacherB: { role: 'teacher', name: '박서윤' },
  stuA1: { role: 'student', name: NAMES[0], student: stu(1) },
  stuA2: { role: 'student', name: NAMES[1], student: stu(2) },
  stuB1: { role: 'student', name: NAMES[5], student: stu(6) },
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
const uid = {};
const prof = {};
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
  for (const [key, u] of Object.entries(USERS)) {
    const { email, userId } = await ensureUser(key);
    const p = await upsert('profiles', [{ user_id: userId, role: u.role, name: u.name }], 'user_id');
    assert.ok(p.status < 300, JSON.stringify(p.data));
    prof[key] = p.data[0].id;
    uid[key] = userId;
    const t = await api('/auth/v1/token?grant_type=password', { method: 'POST', headers: anon,
      body: { email, password: PASSWORD } });
    assert.ok(t.data.access_token, JSON.stringify(t.data));
    tok[key] = t.data.access_token;
  }
  const day = 86400e3;
  let r = await upsert('classes', [
    { id: ID.classA, name: CLASS.A, homeroom_teacher_id: prof.teacherA },
    { id: ID.classB, name: CLASS.B, homeroom_teacher_id: prof.teacherB },
  ]);
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const students = Array.from({ length: 10 }, (_, i) => ({
    id: stu(i + 1), name: NAMES[i], grade: '초3', class_id: i < 5 ? ID.classA : ID.classB,
    consent_status: i === 1 ? 'pending' : 'agreed', profile_id: null,
  }));
  for (const k of ['stuA1', 'stuA2', 'stuB1']) students.find((s) => s.id === USERS[k].student).profile_id = prof[k];
  r = await upsert('students', students);
  assert.ok(r.status < 300, JSON.stringify(r.data));
  r = await upsert('assignments', [
    { id: ID.asgA, class_id: ID.classA, title: 'Unit 2 따라 읽기', type: 'reading', status: 'published', reference_text: 'I have a red bag. My bag is big.', due_at: new Date(Date.now() + 7 * day) },
    { id: ID.asgADraft, class_id: ID.classA, title: 'Unit 4 따라 읽기', type: 'reading', reference_text: 'We go to the park on Sunday.', status: 'draft', due_at: new Date(Date.now() + 7 * day) },
    { id: ID.asgB, class_id: ID.classB, title: 'Unit 2 따라 읽기', type: 'reading', reference_text: 'I have a red bag. My bag is big.', status: 'published', due_at: new Date(Date.now() + 7 * day) },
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
  assert.ok(r.data.students.some((s) => s.name === NAMES[3]));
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
  assert.deepEqual(me.data, [{ id: stu(4), name: NAMES[3] }]);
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

// ── T1 선생님·원장 로그인 ──
test('스스로 가입은 막혀 있음 (계정은 원장 초대로만)', async () => {
  const r = await api('/auth/v1/signup', { method: 'POST', headers: anon,
    body: { email: `stranger-${randomUUID()}@test.speakingbox.example.com`, password: randomBytes(12).toString('hex') } });
  assert.ok(r.status >= 400, `가입이 열려 있음: ${r.status}`);
});

test('로그인 후 내 역할을 읽어 선생님/원장/학생을 구분할 수 있음', async () => {
  const me = async (who) => (await rows(who, `profiles?select=role,name&user_id=eq.${uid[who]}`)).data[0]?.role;
  assert.equal(await me('teacherA'), 'teacher');
  assert.equal(await me('admin'), 'admin');
  assert.equal(await me('stuA1'), 'student'); // 화면에서 선생님 로그인 거부
  assert.equal((await rows('teacherA', `profiles?select=role&user_id=eq.${uid.admin}`)).data.length, 0, '남의 역할은 안 보임');
});

// ── AD-01 반 관리, AD-02 학생 관리 ──
test('반 만들기·수정은 원장만, 선생님은 못 함', async () => {
  const name = `테스트반 임시 ${randomUUID().slice(0, 6)}`;
  const t = await api('/rest/v1/classes', { method: 'POST', headers: as('teacherA'), body: { name } });
  assert.ok(t.status >= 400, '선생님이 반을 만들면 안 됨');
  const a = await api('/rest/v1/classes', { method: 'POST', headers: { ...as('admin'), Prefer: 'return=representation' },
    body: { name, feedback_level: 'basic' } });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.match(a.data[0].class_code, /^[0-9A-F]{6}$/, '반 코드 자동 생성');
  const off = await api(`/rest/v1/classes?id=eq.${a.data[0].id}`, { method: 'PATCH', headers: as('admin'), body: { is_active: false } });
  assert.ok(off.status < 300);
  await api(`/rest/v1/classes?id=eq.${a.data[0].id}`, { method: 'DELETE', headers: svc }); // 테스트가 방금 만든 가짜 반만 정리
});

test('CSV 일괄 등록: 원장만, 10명 등록되고 PIN이 발급되어 로그인됨', async () => {
  await upsert('classes', [{ id: ID.classC, name: CLASS.C, is_active: true }]);
  const tag = randomUUID().slice(0, 4);
  const csvRows = Array.from({ length: 10 }, (_, i) => ({
    name: `가져온학생${i + 1}-${tag}`, grade: '초5', school: '햇살초', class_name: CLASS.C, parent_phone: '010-0000-000' + i }));
  assert.match(JSON.stringify((await rpc('teacherA', 'import_students', { p_rows: csvRows })).data), /admin_only/);
  const r = await rpc('admin', 'import_students', { p_rows: csvRows });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.length, 10);
  assert.ok(r.data.every((x) => /^[0-9]{4}$/.test(x.pin) && x.class_code));
  const login = await fn({ action: 'login', class_code: r.data[0].class_code, student_id: r.data[0].student_id, pin: r.data[0].pin });
  assert.equal(login.data.ok, true, JSON.stringify(login.data));
  // 같은 파일을 또 올리면 중복으로 거부
  assert.match(JSON.stringify((await rpc('admin', 'import_students', { p_rows: csvRows })).data), /row_error:1:duplicate/);
  // 테스트가 방금 만든 가짜 학생만 정리 (로그인하며 생긴 계정 포함)
  const mine = `class_id=eq.${ID.classC}&name=like.${encodeURIComponent('가져온학생*')}`;
  const made = (await api(`/rest/v1/students?select=profiles(user_id)&${mine}&profile_id=not.is.null`, { headers: svc })).data;
  await api(`/rest/v1/students?${mine}`, { method: 'DELETE', headers: svc });
  for (const m of made) await api(`/auth/v1/admin/users/${m.profiles.user_id}`, { method: 'DELETE', headers: svc });
});

test('CSV에 틀린 줄이 하나라도 있으면 아무도 등록 안 됨', async () => {
  const before = (await rows('admin', `students?select=id&class_id=eq.${ID.classC}`)).data.length;
  const bad = [{ name: '정상학생', class_name: CLASS.C }, { name: '이상학생', class_name: '없는반' }];
  assert.match(JSON.stringify((await rpc('admin', 'import_students', { p_rows: bad })).data), /row_error:2:class_not_found/);
  const phone = [{ name: '전화학생', class_name: CLASS.C, parent_phone: '02-123' }];
  assert.match(JSON.stringify((await rpc('admin', 'import_students', { p_rows: phone })).data), /row_error:1:bad_phone/);
  assert.equal((await rows('admin', `students?select=id&class_id=eq.${ID.classC}`)).data.length, before);
});

test('PIN 재발급은 원장만, PIN 칸은 원장도 직접 못 씀', async () => {
  assert.match(JSON.stringify((await rpc('teacherA', 'issue_pins', { p_student_ids: [stu(3)] })).data), /admin_only/);
  const r = await rpc('admin', 'issue_pins', { p_student_ids: [stu(3)] });
  assert.equal(r.data.length, 1);
  assert.match(r.data[0].pin, /^[0-9]{4}$/);
  const w = await api(`/rest/v1/students?id=eq.${stu(3)}`, { method: 'PATCH', headers: as('admin'), body: { pin_hash: 'x' } });
  assert.ok(w.status >= 400, 'pin_hash 직접 쓰기는 막혀야 함');
  const move = await api(`/rest/v1/students?id=eq.${stu(3)}`, { method: 'PATCH', headers: as('teacherA'), body: { class_id: ID.classB } });
  const still = await api(`/rest/v1/students?select=class_id&id=eq.${stu(3)}`, { headers: svc });
  assert.equal(still.data[0].class_id, ID.classA, `선생님은 반 이동 못 함 (${move.status})`);
});

// ── AD-03 선생님 계정 (메일은 안 보내는 '링크' 방식으로만 테스트) ──
const adminFn = (who, body) => api('/functions/v1/admin-users', { method: 'POST',
  headers: who === 'anon' ? anon : as(who), body });

test('선생님 초대·사용 중지는 원장만', async () => {
  assert.equal((await adminFn('teacherA', { action: 'list' })).data.reason, 'admin_only');
  assert.equal((await adminFn('anon', { action: 'list' })).data.reason, 'admin_only');
  const email = `inv-${randomUUID().slice(0, 8)}@test.speakingbox.example.com`;
  const inv = await adminFn('admin', { action: 'invite', email, name: '초대선생님', via: 'link', redirect_to: 'http://localhost:5173/' });
  assert.equal(inv.data.ok, true, JSON.stringify(inv.data));
  assert.match(inv.data.link, /type=invite/);
  const again = await adminFn('admin', { action: 'invite', email, name: '또', via: 'link', redirect_to: 'http://localhost:5173/' });
  assert.equal(again.data.ok, true, '아직 가입 안 했으면 다시 초대(새 링크) 가능');
  assert.equal((await adminFn('admin', { action: 'invite', email: 'teachera@test.speakingbox.example.com', name: '중복', via: 'link' })).data.reason, 'exists');
  const find = async () => (await adminFn('admin', { action: 'list' })).data.staff.find((x) => x.email === email);
  const me = await find();
  assert.deepEqual([me.role, me.active, me.joined], ['teacher', true, false]);
  assert.equal((await adminFn('admin', { action: 'set_active', profile_id: me.profile_id, active: false })).data.ok, true);
  assert.equal((await find()).active, false);
  const adminRow = (await adminFn('admin', { action: 'list' })).data.staff.find((x) => x.role === 'admin');
  assert.equal((await adminFn('admin', { action: 'set_active', profile_id: adminRow.profile_id, active: false })).data.reason, 'not_teacher');
  // 테스트가 방금 만든 가짜 계정만 정리
  const users = (await api('/auth/v1/admin/users?per_page=1000', { headers: svc })).data.users;
  await api(`/auth/v1/admin/users/${users.find((u) => u.email === email).id}`, { method: 'DELETE', headers: svc });
});

test('사용 중지된 선생님은 이미 로그인해 있어도 바로 0행', async () => {
  const q = `students?select=id&class_id=eq.${ID.classB}`;
  assert.equal((await rows('teacherB', q)).data.length, 5);
  const ban = (d) => api(`/auth/v1/admin/users/${uid.teacherB}`, { method: 'PUT', headers: svc, body: { ban_duration: d } });
  assert.ok((await ban('876000h')).status < 300);
  try {
    assert.equal((await rows('teacherB', q)).data.length, 0, '중지 후 같은 출입증으로 못 봐야 함');
    assert.equal((await rows('teacherB', `assignments?select=id&class_id=eq.${ID.classB}`)).data.length, 0);
  } finally {
    await ban('none');
  }
  assert.equal((await rows('teacherB', q)).data.length, 5, '다시 사용하면 다시 보임');
});

// ── AD-04 녹음 동의 ──
test('동의 상태는 원장만 바꿈, 선생님은 못 바꿈', async () => {
  const q = `/rest/v1/students?id=eq.${stu(2)}`;
  const t = await api(`${q}&select=id`, { method: 'PATCH', headers: { ...as('teacherA'), Prefer: 'return=representation' }, body: { consent_status: 'refused' } });
  assert.equal(t.data.length ?? 0, 0, '선생님이 동의 상태를 바꾸면 안 됨');
  const a = await api(`${q}&select=consent_status`, { method: 'PATCH', headers: { ...as('admin'), Prefer: 'return=representation' },
    body: { consent_status: 'agreed', consent_at: '2026-12-01' } });
  assert.equal(a.data[0].consent_status, 'agreed');
});

// ── M2 / TC-01 숙제 만들기 ──
test('숙제 만들기: 맡은 반에만, 만든 사람은 서버가 기록, 여러 반 중 하나라도 남의 반이면 전부 거부', async () => {
  const body = (class_id, extra = {}) => ({ class_id, title: `테스트숙제 ${randomUUID().slice(0, 6)}`, type: 'reading',
    reference_text: 'I like apples.', due_at: new Date(Date.now() + 86400e3).toISOString(), created_by: prof.teacherB, ...extra });
  const ok = await api('/rest/v1/assignments?select=id,created_by,status', { method: 'POST',
    headers: { ...as('teacherA'), Prefer: 'return=representation' }, body: [body(ID.classA)] });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data[0].created_by, prof.teacherA, '만든 사람을 남으로 속일 수 없음');
  assert.equal(ok.data[0].status, 'draft', '기본은 임시저장');
  const mixed = await api('/rest/v1/assignments', { method: 'POST', headers: as('teacherA'), body: [body(ID.classA), body(ID.classB)] });
  assert.ok(mixed.status >= 400, '남의 반이 섞이면 거부');
  const tooLong = await api('/rest/v1/assignments', { method: 'POST', headers: as('teacherA'), body: [body(ID.classA, { max_sec: 301 })] });
  assert.ok(tooLong.status >= 400, '최대 5분 넘으면 거부');
  const bad = await api('/rest/v1/assignments', { method: 'POST', headers: as('teacherA'), body: [body(ID.classA, { min_sec: 60, max_sec: 30 })] });
  assert.ok(bad.status >= 400, '최소가 최대보다 길면 거부');
  // 학생은 임시저장 숙제를 못 봄
  assert.equal((await rows('stuA1', `assignments?select=id&id=eq.${ok.data[0].id}`)).data.length, 0);
  await api(`/rest/v1/assignments?id=eq.${ok.data[0].id}`, { method: 'DELETE', headers: svc }); // 방금 만든 가짜 숙제만 정리
});

// ── M2 / ST-02·03 학생 숙제 목록 ──
test('내 숙제 목록: 남은 횟수와 "지금 낼 수 있는지"가 제출 규칙과 같음', async () => {
  const mine = async (who, id) => (await rpc(who, 'my_homework', {})).data.find((x) => x.id === id);
  const asg = await freshAssignment(ID.classA);
  let h = await mine('stuA1', asg);
  assert.deepEqual([h.attempts_left, h.block_reason, h.latest_status], [3, null, null]);
  for (let n = 1; n <= 3; n++) await submit('stuA1', asg, n);
  h = await mine('stuA1', asg);
  assert.deepEqual([h.attempts_used, h.attempts_left, h.block_reason, h.latest_status], [3, 0, 'no_attempts_left', 'uploaded']);
  const closed = await freshAssignment(ID.classA, { dueInDays: -5, lateInDays: -1 });
  assert.equal((await mine('stuA1', closed)).block_reason, 'deadline_passed');
  const late = await freshAssignment(ID.classA, { dueInDays: -1 });
  assert.equal((await mine('stuA1', late)).block_reason, null, '지각 기간 안이면 낼 수 있음');
  // 다른 반·임시저장 숙제는 목록에 없음
  const list = (await rpc('stuA1', 'my_homework', {})).data.map((x) => x.id);
  assert.ok(!list.includes(ID.asgB) && !list.includes(ID.asgADraft));
  // 동의 안 했으면 막힘
  await api(`/rest/v1/students?id=eq.${stu(2)}`, { method: 'PATCH', headers: svc, body: { consent_status: 'pending' } });
  assert.equal((await mine('stuA2', asg)).block_reason, 'consent_required');
  assert.equal((await rpc('teacherA', 'my_homework', {})).data.length, 0, '선생님에게는 빈 목록');
});

// 테스트가 만든 가짜 "테스트 제출" 숙제와 그 제출·녹음 파일만 정리 (다음 실행·화면 확인이 깨끗하도록)
after(async () => {
  // 가짜 반(A·B·C) 안의 것만: 실제 반에 같은 이름 숙제가 있어도 건드리지 않음 (12-5)
  const fake = `class_id=in.(${ID.classA},${ID.classB},${ID.classC})`;
  const asgs = (await api(`/rest/v1/assignments?select=id&${fake}&title=like.${encodeURIComponent('테스트 제출 *')}`, { headers: svc })).data;
  if (!asgs.length) return;
  const ids = asgs.map((a) => a.id).join(',');
  // 제출 안 된 채 올라간 파일(거절·다시 녹음 테스트)까지: 가짜 학생 10명 × 회차 1~10
  for (const a of asgs) {
    const paths = Array.from({ length: 100 }, (_, i) => `${a.id}/${stu(Math.floor(i / 10) + 1)}/${(i % 10) + 1}.wav`);
    await api('/storage/v1/object/recordings', { method: 'DELETE', headers: svc, body: { prefixes: paths } });
  }
  for (const t of ['notifications', 'extra_attempts', 'submissions', 'assignments']) {
    const col = t === 'assignments' ? 'id' : 'assignment_id';
    const r = await api(`/rest/v1/${t}?${col}=in.(${ids})`, { method: 'DELETE', headers: svc });
    assert.ok(r.status < 300, `${t} 정리 실패 ${JSON.stringify(r.data)}`);
  }
});

test('제출 기록: 선생님은 상태만 바꿀 수 있고, 녹음 위치·학생·회차는 못 바꿈', async () => {
  const asg = await freshAssignment(ID.classA);
  await submit('stuA1', asg, 1);
  const [s] = (await api(`/rest/v1/submissions?select=id,audio_path&assignment_id=eq.${asg}`, { headers: svc })).data;
  const patch = (body) => api(`/rest/v1/submissions?id=eq.${s.id}`, { method: 'PATCH', headers: as('teacherA'), body });
  for (const body of [{ audio_path: `${ID.asgB}/${stu(6)}/1.wav` }, { student_id: stu(2) }, { attempt_no: 9 }, { is_late: true }]) {
    const r = await patch(body);
    assert.ok(r.status >= 400, `${JSON.stringify(body)}는 거부돼야 함: ${r.status}`);
  }
  assert.ok((await patch({ status: 'review_ready' })).status < 300, '상태는 바꿀 수 있음');
  const [after] = (await api(`/rest/v1/submissions?select=audio_path,status&id=eq.${s.id}`, { headers: svc })).data;
  assert.deepEqual(after, { audio_path: s.audio_path, status: 'review_ready' });
  // 최고 권한으로도 정해진 모양이 아닌 위치는 못 넣음 (DB 규칙)
  const bad = await api(`/rest/v1/submissions?id=eq.${s.id}`, { method: 'PATCH', headers: svc, body: { audio_path: '../x.wav' } });
  assert.ok(bad.status >= 400, 'DB 규칙이 이상한 위치 거부');
});

test('숙제 글 길이: 서버가 제목 80자·문장 3000자 넘으면 거절', async () => {
  const post = (extra) => api('/rest/v1/assignments', { method: 'POST', headers: { ...as('teacherA'), Prefer: 'return=minimal' },
    body: { class_id: ID.classA, title: '길이 확인', type: 'reading', status: 'draft', due_at: new Date(Date.now() + 86400e3).toISOString(), ...extra } });
  assert.ok((await post({ title: 'x'.repeat(81) })).status >= 400);
  assert.ok((await post({ reference_text: 'x'.repeat(3001) })).status >= 400);
});

test('다시 녹음: 아직 안 낸 내 파일은 덮어쓰기, 낸 파일·남의 파일은 못 덮어씀', async () => {
  const asg = await freshAssignment(ID.classA);
  const sid = USERS.stuA1.student;
  const put = (who, path) => api(`/storage/v1/object/recordings/${path}`, { method: 'POST',
    headers: { ...as(who), 'Content-Type': 'audio/wav', 'x-upsert': 'true' }, raw: wav() });
  assert.ok((await put('stuA1', `${asg}/${sid}/1.wav`)).status < 300);
  assert.ok((await put('stuA1', `${asg}/${sid}/1.wav`)).status < 300, '제출 전에는 다시 올리면 덮어씀');
  assert.ok((await put('stuA2', `${asg}/${sid}/1.wav`)).status >= 400, '다른 학생 폴더는 못 씀');
  const r = await rpc('stuA1', 'submit_attempt', { p_assignment_id: asg, p_source: 'record', p_duration_sec: 10 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok((await put('stuA1', `${asg}/${sid}/1.wav`)).status >= 400, '제출된 녹음은 덮어쓸 수 없음');
  assert.ok((await put('stuA1', `${asg}/${sid}/2.wav`)).status < 300, '다음 회차는 올릴 수 있음');
});

test('자동 점검: 짧거나 소리가 거의 없으면 "확인 필요", 기준값은 설정 표(읽기만 가능)', async () => {
  const sid = USERS.stuA1.student;
  const send = async (dur, ratio) => {
    const asg = await freshAssignment(ID.classA); // 최소 길이 기본 2초
    await upload('stuA1', `${asg}/${sid}/1.wav`);
    const r = await rpc('stuA1', 'submit_attempt', { p_assignment_id: asg, p_source: 'record', p_duration_sec: dur, p_silent_ratio: ratio });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.status;
  };
  assert.equal(await send(10, 0.3), 'uploaded');
  assert.equal(await send(1, 0.3), 'needs_check', '최소 길이보다 짧음');
  assert.equal(await send(10, 0.95), 'needs_check', '조용한 구간이 90% 넘음');
  const set = await rows('stuA1', 'app_settings?select=key,value');
  assert.ok(set.data.some((x) => x.key === 'silence_rms'), '학생도 기준값을 읽을 수 있음(경고 표시용)');
  const w = await api('/rest/v1/app_settings?key=eq.silence_rms', { method: 'PATCH', headers: { ...as('teacherA'), Prefer: 'return=representation' }, body: { value: 1 } });
  assert.deepEqual(w.data, [], '선생님은 기준값을 못 바꿈');
});

// ── M2 / TC-02 예시 음성 ──
test('예시 음성: 담당 선생님만 올림, 학생은 게시된 숙제 것만 들음', async () => {
  const put = (who, asg) => api(`/storage/v1/object/model-audio/${asg}.wav`, { method: 'POST',
    headers: { ...as(who), 'Content-Type': 'audio/wav', 'x-upsert': 'true' }, raw: wav() });
  const sign = (who, asg) => api(`/storage/v1/object/sign/model-audio/${asg}.wav`, { method: 'POST', headers: as(who), body: { expiresIn: 60 } });
  assert.ok((await put('teacherA', ID.asgA)).status < 300, '담당 선생님은 올릴 수 있어야 함');
  assert.ok((await put('teacherA', ID.asgADraft)).status < 300);
  assert.ok((await put('teacherB', ID.asgA)).status >= 400, '다른 반 선생님은 못 올림');
  assert.ok((await put('stuA1', ID.asgA)).status >= 400, '학생은 못 올림');
  assert.equal((await sign('stuA1', ID.asgA)).status, 200, '학생은 게시된 숙제 예시를 들을 수 있음');
  assert.ok((await sign('stuA1', ID.asgADraft)).status >= 400, '임시저장 숙제 예시는 못 들음');
  assert.ok((await sign('stuB1', ID.asgA)).status >= 400, '다른 반 학생은 못 들음');
  await api('/storage/v1/object/model-audio', { method: 'DELETE', headers: svc, body: { prefixes: [`${ID.asgA}.wav`, `${ID.asgADraft}.wav`] } });
});

test('원어민 자동 음성: 그 반 선생님·원장만 부를 수 있고, 학생·다른 반 선생님은 거부', async () => {
  const asg = await freshAssignment(ID.classA); // 문장 없는 숙제 → 허락된 사람은 "만들 것 없음"으로 끝남(Azure 안 부름)
  const tts = (who) => api('/functions/v1/tts-model-audio', { method: 'POST',
    headers: who === 'anon' ? anon : as(who), body: { assignment_id: asg } });
  for (const who of ['stuA1', 'teacherB']) {
    const r = await tts(who);
    assert.equal(r.status, 403, `${who}는 거부돼야 함: ${JSON.stringify(r.data)}`);
  }
  assert.ok((await tts('anon')).status >= 400, '로그인 안 한 사람 거부');
  for (const who of ['teacherA', 'admin']) {
    const r = await tts(who);
    assert.equal(r.status, 200, `${who}는 허용: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.skipped, 'no_text');
  }
  assert.equal((await rpc('stuA1', 'can_edit_assignment', { p_id: asg })).data, false);
});

test('원어민 자동 음성: 예시 음성 위치에 다른 경로를 적어 다른 파일을 지우게 할 수 없음', async () => {
  const asg = await freshAssignment(ID.classA);
  const other = await freshAssignment(ID.classB);
  for (const bad of [`../recordings/${other}/x/1.wav`, `${other}.wav`, `${asg}.wav/../${other}.wav`]) {
    const r = await api(`/rest/v1/assignments?id=eq.${asg}`, { method: 'PATCH', headers: as('teacherA'),
      body: { model_audio_path: bad, model_audio_tts: true } });
    assert.ok(r.status >= 400, `"${bad}"는 거부돼야 함: ${r.status}`);
  }
  const ok = await api(`/rest/v1/assignments?id=eq.${asg}`, { method: 'PATCH', headers: as('teacherA'),
    body: { model_audio_path: `${asg}.tts.wav`, model_audio_tts: true } });
  assert.ok(ok.status < 300, '자기 숙제 이름은 허용');
  const r = await api('/functions/v1/tts-model-audio', { method: 'POST', headers: as('teacherA'), body: { assignment_id: asg } });
  assert.equal(r.data.skipped, 'no_text');
  const [after] = (await api(`/rest/v1/assignments?select=model_audio_path,model_audio_tts&id=eq.${asg}`, { headers: svc })).data;
  assert.deepEqual(after, { model_audio_path: null, model_audio_tts: false });
});

test('원어민 자동 음성: 선생님 녹음은 그대로 두고, 문장이 그대로면 다시 만들지 않음', async () => {
  const asg = await freshAssignment(ID.classA);
  const set = (body) => api(`/rest/v1/assignments?id=eq.${asg}`, { method: 'PATCH', headers: svc, body });
  const tts = () => api('/functions/v1/tts-model-audio', { method: 'POST', headers: as('teacherA'), body: { assignment_id: asg } });
  const row = async () => (await api(`/rest/v1/assignments?select=model_audio_path,model_audio_tts&id=eq.${asg}`, { headers: svc })).data[0];
  await set({ type: 'reading', reference_text: 'I like books.', model_audio_path: `${asg}.wav`, model_audio_tts: false });
  assert.equal((await tts()).data.skipped, 'teacher_audio');
  assert.deepEqual(await row(), { model_audio_path: `${asg}.wav`, model_audio_tts: false }, '선생님 녹음 유지');
  await set({ model_audio_path: `${asg}.tts.wav`, model_audio_tts: true, model_audio_text: 'I like books.' });
  assert.equal((await tts()).data.skipped, 'same', '문장 그대로면 애저를 부르지 않음');
  await set({ reference_text: 'I like cats.' });
  const r = await tts(); // 문장이 바뀜 → 새로 만들려 함 (애저 키가 없으면 not_configured)
  assert.ok(r.data.made || r.data.reason === 'not_configured', JSON.stringify(r.data));
});

// ── M3 / SY-03 AI 분석 작업, TC-09 다시 분석 ──
const job = async (subId) => (await api(`/rest/v1/analysis_jobs?submission_id=eq.${subId}&select=*`, { headers: svc })).data[0];
const setJob = (subId, body) => api(`/rest/v1/analysis_jobs?submission_id=eq.${subId}`, { method: 'PATCH', headers: svc, body });
const svcRpc = (fn, body) => api(`/rest/v1/rpc/${fn}`, { method: 'POST', headers: svc, body });
// 제출하면 서버 함수가 바로 분석을 시작함 → 끝날 때까지 기다린 뒤 손댐 (최대 30초)
async function settled(subId) {
  for (let i = 0; i < 30; i++) {
    const j = await job(subId);
    if (!['queued', 'running'].includes(j.state) || (j.state === 'queued' && new Date(j.next_run_at) > new Date())) return j;
    await new Promise((ok) => { setTimeout(ok, 1000); });
  }
  return job(subId);
}

test('분석 작업: 제출하면 작업이 생기고, 작업 함수는 서버만 부를 수 있음', async () => {
  const asg = await freshAssignment(ID.classA);
  const subId = (await submit('stuA1', asg, 1)).data.id;
  assert.ok(await job(subId), '제출하면 분석 작업이 생김');
  for (const who of ['stuA1', 'teacherA', 'admin']) {
    assert.ok((await rpc(who, 'claim_analysis_job', { p_job: randomUUID() })).status >= 400, `${who}는 작업을 맡을 수 없음`);
    assert.ok((await rpc(who, 'fail_analysis_job', { p_job: randomUUID(), p_error: 'x', p_busy: false })).status >= 400);
  }
});

test('분석 실패: 1분 뒤, 5분 뒤 다시 하고, 3번째도 실패하면 "분석 실패"', async () => {
  const asg = await freshAssignment(ID.classA);
  const subId = (await submit('stuA1', asg, 1)).data.id;
  const j = await settled(subId);
  const fail = async (tries) => {
    await setJob(subId, { state: 'running', tries });
    await svcRpc('fail_analysis_job', { p_job: j.id, p_error: 'test', p_busy: false });
    return job(subId);
  };
  let r = await fail(1);
  assert.equal(r.state, 'queued');
  assert.ok(Math.abs(new Date(r.next_run_at) - Date.now() - 60e3) < 15e3, '첫 재시도는 1분 뒤');
  r = await fail(2);
  assert.ok(Math.abs(new Date(r.next_run_at) - Date.now() - 300e3) < 15e3, '두 번째는 5분 뒤');
  await api(`/rest/v1/submissions?id=eq.${subId}`, { method: 'PATCH', headers: svc, body: { status: 'analyzing' } });
  r = await fail(3);
  assert.equal(r.state, 'error');
  const sub = (await api(`/rest/v1/submissions?id=eq.${subId}&select=status`, { headers: svc })).data[0];
  assert.equal(sub.status, 'failed');
  r = await (async () => { await setJob(subId, { state: 'running', tries: 1 }); await svcRpc('fail_analysis_job', { p_job: j.id, p_error: 'busy', p_busy: true }); return job(subId); })();
  assert.equal(r.tries, 0, '바쁨(429)은 횟수에 안 셈');
  await setJob(subId, { state: 'error' }); // 테스트 작업은 다시 안 돌게
});

test('다시 분석: 그 반 선생님·원장만, 승인된 제출은 거부', async () => {
  const asg = await freshAssignment(ID.classA);
  const subId = (await submit('stuA1', asg, 1)).data.id;
  await settled(subId);
  assert.ok((await rpc('teacherB', 'reanalyze_submission', { p_submission: subId })).status >= 400, '다른 반 선생님 거부');
  assert.ok((await rpc('stuA1', 'reanalyze_submission', { p_submission: subId })).status >= 400, '학생 거부');
  await setJob(subId, { state: 'error' });
  let r = await rpc('teacherA', 'reanalyze_submission', { p_submission: subId });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const j = await job(subId);
  assert.ok(j.tries <= 1 && j.state !== 'error' && j.last_error === null, `작업이 처음부터 다시 ${JSON.stringify(j)}`); // 서버가 바로 맡으면 1
  await settled(subId);
  await api(`/rest/v1/submissions?id=eq.${subId}`, { method: 'PATCH', headers: svc, body: { status: 'approved' } });
  r = await rpc('admin', 'reanalyze_submission', { p_submission: subId });
  assert.ok(r.status >= 400 && JSON.stringify(r.data).includes('already_approved'), JSON.stringify(r.data));
});

// ── M4 / TC-05·06 검토·승인 ──
// 분석이 끝난 뒤(가짜 무음 파일이라 "확인 필요") 상태와 AI 초안을 시험용으로 정해 둠
async function reviewable(who, { status = 'review_ready', draft = { praise: 'AI 칭찬', improvements: ['AI 고칠 점'], practice_words: ['bag'], teacher_note: '선생님 메모' } } = {}) {
  const asg = await freshAssignment(ID.classA);
  const subId = (await submit(who, asg, 1)).data.id;
  await settled(subId);
  await setJob(subId, { state: 'done' });
  await api(`/rest/v1/submissions?id=eq.${subId}`, { method: 'PATCH', headers: svc, body: { status } });
  assert.ok((await upsert('feedbacks', [{ submission_id: subId, ai_draft: { ...draft, stars: 2 }, stars: 2, status: 'draft', final: null }], 'submission_id')).status < 300);
  return subId;
}
const subStatus = async (id) => (await api(`/rest/v1/submissions?id=eq.${id}&select=status`, { headers: svc })).data[0].status;

test('승인: 그 반 선생님만, 승인하면 학생에게 고친 최종본과 별점이 보임', async () => {
  const subId = await reviewable('stuA1');
  const final = { praise: '선생님이 고친 칭찬', improvements: ['천천히 읽어 봐요'], practice_words: ['bag'], teacher_note: '메모' };
  assert.ok((await rpc('teacherB', 'approve_feedback', { p_submission: subId, p_final: final, p_stars: 3 })).status >= 400, '다른 반 선생님 거부');
  assert.ok((await rpc('stuA1', 'approve_feedback', { p_submission: subId, p_final: final, p_stars: 3 })).status >= 400, '학생 거부');
  assert.ok(!(await rpc('stuA1', 'student_feedbacks', {})).data.some((f) => f.submission_id === subId), '승인 전엔 안 보임');
  assert.match(JSON.stringify((await rpc('teacherA', 'approve_feedback', { p_submission: subId, p_final: { praise: ' ' }, p_stars: 3 })).data), /praise_required/);
  const r = await rpc('teacherA', 'approve_feedback', { p_submission: subId, p_final: final, p_stars: 3, p_review_sec: 42 });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  assert.equal(await subStatus(subId), 'approved');
  const f = (await rpc('stuA1', 'student_feedbacks', {})).data.find((x) => x.submission_id === subId);
  assert.equal(f.final.praise, '선생님이 고친 칭찬');
  assert.equal(f.stars, 3);
  assert.equal(f.final.teacher_note, undefined, '선생님 메모는 학생에게 안 감');
  const fb = (await api(`/rest/v1/feedbacks?submission_id=eq.${subId}&select=edited,approved_by,review_sec`, { headers: svc })).data[0];
  assert.deepEqual(fb, { edited: true, approved_by: prof.teacherA, review_sec: 42 }, '검토 시간(초)도 남음');
  // 1시간 넘게 켜 둔 화면은 지표에서 뺌
  await rpc('teacherA', 'approve_feedback', { p_submission: subId, p_final: final, p_stars: 3, p_review_sec: 5000 });
  assert.equal((await api(`/rest/v1/feedbacks?submission_id=eq.${subId}&select=review_sec`, { headers: svc })).data[0].review_sec, null);
});

test('일괄 승인: "검토 대기"만 AI 초안 그대로 승인, "확인 필요"·다른 반은 건너뜀', async () => {
  const ok = await reviewable('stuA1');
  const check = await reviewable('stuA1', { status: 'needs_check' });
  assert.equal((await rpc('teacherB', 'approve_many', { p_submissions: [ok, check] })).data, 0, '다른 반 선생님은 0건');
  const r = await rpc('teacherA', 'approve_many', { p_submissions: [ok, check] });
  assert.equal(r.data, 1, JSON.stringify(r.data));
  assert.equal(await subStatus(ok), 'approved');
  assert.equal(await subStatus(check), 'needs_check');
  const f = (await rpc('stuA1', 'student_feedbacks', {})).data.find((x) => x.submission_id === ok);
  assert.equal(f.final.praise, 'AI 칭찬');
  assert.equal(f.final.teacher_note, undefined);
});

test('검토 중 표시: 다른 선생님이 2분 안에 보고 있으면 이름이 보임', async () => {
  const subId = await reviewable('stuA1');
  assert.equal((await rpc('teacherA', 'review_ping', { p_submission: subId })).data, null);
  assert.equal((await rpc('admin', 'review_ping', { p_submission: subId })).data, USERS.teacherA.name);
  assert.ok((await rpc('teacherB', 'review_ping', { p_submission: subId })).status >= 400, '다른 반 선생님 거부');
});

// ── M5 미제출 알림(SY-04)·녹음 자동 삭제(SY-05)·원장 대시보드(AD-05, 06) ──

test('미제출 알림: 내일 마감·안 낸 학생·동의·번호 있음만 대기열에, 같은 숙제는 한 번만, 스위치 꺼지면 0', async () => {
  const asg = await freshAssignment(ID.classA);
  const k = new Date(Date.now() + 9 * 3600e3); // 한국 날짜로 내일 21:00
  const due = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + 1, 12));
  await api(`/rest/v1/assignments?id=eq.${asg}`, { method: 'PATCH', headers: svc, body: { due_at: due } });
  const ids = [1, 2, 3, 4].map(stu); // 1: 냄, 2: 동의 안 함, 3: 알림 대상, 4: 번호 없음
  const old = (await api(`/rest/v1/students?select=id,parent_phone&id=in.(${ids})`, { headers: svc })).data;
  try {
    for (const [n, phone] of [[1, '01000000001'], [2, '01000000002'], [3, '01000000003'], [4, null]]) {
      await api(`/rest/v1/students?id=eq.${stu(n)}`, { method: 'PATCH', headers: svc, body: { parent_phone: phone } });
    }
    assert.ok((await submit('stuA1', asg, 1)).status < 300);
    assert.ok((await rpc('teacherA', 'queue_missing_reminders', { p_class: ID.classA, p_force: true })).status >= 400, '선생님은 못 부름');
    assert.ok((await rpc('admin', 'queue_missing_reminders', { p_class: ID.classA, p_force: true })).status >= 400, '원장도 직접 못 부름');
    assert.equal((await svcRpc('queue_missing_reminders', { p_class: ID.classA })).data, 0, '전체 스위치 꺼짐 → 0');
    await svcRpc('queue_missing_reminders', { p_class: ID.classA, p_force: true });
    await svcRpc('queue_missing_reminders', { p_class: ID.classA, p_force: true });
    const q = (await api(`/rest/v1/notifications?assignment_id=eq.${asg}&select=student_id,phone,status`, { headers: svc })).data;
    assert.deepEqual(q, [{ student_id: stu(3), phone: '01000000003', status: 'queued' }]);
    // 시험 모드(기본값): 실제로 안 보내고 "test"로 기록, 문구는 남김
    assert.equal((await daily({ job: 'sms' })).status, 202);
    let n;
    for (let i = 0; i < 15 && n?.status !== 'test'; i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      n = (await api(`/rest/v1/notifications?assignment_id=eq.${asg}&select=status,message,sent_at`, { headers: svc })).data[0];
    }
    assert.equal(n.status, 'test');
    assert.equal(n.sent_at, null);
    assert.match(n.message, new RegExp(`${NAMES[2]} 학생 .*테스트 제출`));
    // 알림 끈 숙제는 안 감
    const off = await freshAssignment(ID.classA);
    await api(`/rest/v1/assignments?id=eq.${off}`, { method: 'PATCH', headers: svc, body: { due_at: due, remind_enabled: false } });
    await svcRpc('queue_missing_reminders', { p_class: ID.classA, p_force: true });
    assert.equal((await api(`/rest/v1/notifications?assignment_id=eq.${off}&select=id`, { headers: svc })).data.length, 0);
    // 기록은 원장만 봄
    assert.equal((await rows('teacherA', `notifications?assignment_id=eq.${asg}&select=id`)).data.length, 0);
    assert.equal((await rows('admin', `notifications?assignment_id=eq.${asg}&select=id`)).data.length, 1);
  } finally {
    for (const s of old) await api(`/rest/v1/students?id=eq.${s.id}`, { method: 'PATCH', headers: svc, body: { parent_phone: s.parent_phone } });
  }
});

const daily = (body, secret = env.JOB_SECRET) => api('/functions/v1/daily-jobs', { method: 'POST',
  headers: { 'x-job-secret': secret ?? '' }, body });

test('녹음 자동 삭제: 보관 기간 지난 파일만 지우고 점수·제출 기록은 남김, 비밀 신호 없으면 거부', async () => {
  assert.equal((await daily({ job: 'cleanup' }, 'wrong')).status, 403);
  const oldAsg = await freshAssignment(ID.classA);
  const newAsg = await freshAssignment(ID.classA);
  assert.ok((await submit('stuA1', oldAsg, 1)).status < 300);
  assert.ok((await submit('stuA1', newAsg, 1)).status < 300);
  const sub = async (a) => (await api(`/rest/v1/submissions?assignment_id=eq.${a}&select=id,audio_path,audio_deleted_at`, { headers: svc })).data[0];
  const o = await sub(oldAsg);
  const n = await sub(newAsg);
  const longAgo = new Date(); longAgo.setMonth(longAgo.getMonth() - 13);
  await api(`/rest/v1/submissions?id=eq.${o.id}`, { method: 'PATCH', headers: svc, body: { submitted_at: longAgo } });
  await settled(o.id); // 제출하면 AI 분석이 돌아서, 끝난 뒤에 점수를 적어야 덮어쓰이지 않음
  await upsert('analyses', [{ submission_id: o.id, transcript: 'old one', pron_score: 80 }], 'submission_id');
  assert.equal((await daily({ job: 'cleanup' })).status, 202);
  let gone;
  for (let i = 0; i < 20 && !gone; i++) { await new Promise((ok) => setTimeout(ok, 1000)); gone = (await sub(oldAsg)).audio_deleted_at; }
  assert.ok(gone, '12개월 지난 제출은 지운 날짜가 적힘');
  const file = (p) => api(`/storage/v1/object/recordings/${p}`, { headers: svc });
  assert.ok((await file(o.audio_path)).status >= 400, '오래된 파일은 없어짐');
  assert.equal((await file(n.audio_path)).status, 200, '최근 파일은 남음');
  assert.equal((await sub(newAsg)).audio_deleted_at, null);
  const an = (await api(`/rest/v1/analyses?submission_id=eq.${o.id}&select=transcript,pron_score`, { headers: svc })).data[0];
  assert.deepEqual(an, { transcript: 'old one', pron_score: 80 }, '점수·받아쓰기는 남음');
  await api(`/rest/v1/analyses?submission_id=eq.${o.id}`, { method: 'DELETE', headers: svc });
});

test('원장 대시보드: 원장만, A반 숫자가 DB와 일치', async () => {
  assert.ok((await rpc('teacherA', 'admin_stats', {})).status >= 400, '선생님 거부');
  assert.ok((await rpc('stuA1', 'admin_stats', {})).status >= 400, '학생 거부');
  const asg = await freshAssignment(ID.classA);
  assert.ok((await submit('stuA1', asg, 1)).status < 300);
  const r = await rpc('admin', 'admin_stats', {});
  assert.ok(r.status < 300, JSON.stringify(r.data));
  // 직접 세기: A반 게시 숙제(마감 28일 전부터) × 활동 학생, 그중 낸 칸·승인 칸
  const since = new Date(Date.now() - 28 * 86400e3).toISOString();
  const hw = (await api(`/rest/v1/assignments?select=id&class_id=eq.${ID.classA}&status=eq.published&due_at=gte.${since}`, { headers: svc })).data.map((a) => a.id);
  const st = (await api(`/rest/v1/students?select=id&class_id=eq.${ID.classA}&is_active=eq.true`, { headers: svc })).data.map((s) => s.id);
  const subs = (await api(`/rest/v1/submissions?select=student_id,status&is_latest=eq.true&assignment_id=in.(${hw})`, { headers: svc })).data
    .filter((s) => st.includes(s.student_id));
  const a = r.data.classes.find((c) => c.name === CLASS.A);
  assert.deepEqual(a, { name: CLASS.A, expected: hw.length * st.length, submitted: subs.length, approved: subs.filter((s) => s.status === 'approved').length });
  const t = r.data.teachers.find((x) => x.name === USERS.teacherA.name);
  assert.ok(t.expected >= a.expected, '선생님 A 숫자에 A반이 들어감');
  assert.equal(r.data.weeks.length, 4);
  assert.ok(Number.isFinite(Number(r.data.ai.count)) && Number(r.data.ai.usd_krw) > 0);
});
