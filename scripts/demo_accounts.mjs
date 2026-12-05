// 원장님 체험용 계정 만들기 (가짜 데이터). 여러 번 돌려도 같은 결과.
// 공부·체험용이라 일부러 아주 쉬운 값 (README에 공개, 원장님 결정 2026-12-05):
// - 원장 정윤호 admin@example.com / 선생님 김하늘(초4 Grape 담임) teacher@example.com, 비밀번호 demo1234
// - 학생 한예린(초4 Grape) : 반 코드 DEMO01 → 한예린 → PIN 1234
// example.com은 메일이 실제로 가지 않는 예약 주소. 자동 테스트는 이 계정을 건드리지 않음.
// 실행: node scripts/demo_accounts.mjs
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';

const read = (f) => Object.fromEntries(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  .split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const env = read('.env');
const SECRET = env.SUPABASE_SECRET_KEY;
const CONFIG = readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
const URL_ = CONFIG.match(/https:\/\/[\w-]+\.supabase\.co/)[0]; // 앱과 같은 서버 (코드에 주소를 따로 적지 않음)
const PUB = CONFIG.match(/sb_publishable_[\w-]+/)[0];
const svc = { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' };
const password = 'demo1234'; // ponytail: 공개 체험용. 실제 학생을 넣기 전에 계정을 지우거나 바꿀 것(알려진 문제 A3)

async function api(path, { method = 'GET', headers = svc, body } = {}) {
  const res = await fetch(URL_ + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${text}`);
  return data;
}

async function user(email, oldEmail, role, name) {
  const { users } = await api('/auth/v1/admin/users?per_page=1000');
  let u = users.find((x) => x.email === email) || users.find((x) => x.email === oldEmail);
  u = u
    ? await api(`/auth/v1/admin/users/${u.id}`, { method: 'PUT', body: { email, password, email_confirm: true } })
    : await api('/auth/v1/admin/users', { method: 'POST', body: { email, password, email_confirm: true } });
  const [p] = await api('/rest/v1/profiles?on_conflict=user_id', { method: 'POST',
    headers: { ...svc, Prefer: 'resolution=merge-duplicates,return=representation' }, body: [{ user_id: u.id, role, name }] });
  return p.id;
}

const ADMIN = 'admin@example.com';
const TEACHER = 'teacher@example.com';
await user(ADMIN, 'demo-admin@test.speakingbox.example.com', 'admin', '정윤호');
const teacherId = await user(TEACHER, 'demo-teacher@test.speakingbox.example.com', 'teacher', '김하늘');

const [grape] = await api(`/rest/v1/classes?select=id,class_code&name=eq.${encodeURIComponent('초4 Grape')}`);
if (!grape) throw new Error('초4 Grape 반이 없음');
await api(`/rest/v1/classes?id=eq.${grape.id}`, { method: 'PATCH', body: { homeroom_teacher_id: teacherId, class_code: 'DEMO01' } });

const [stu] = await api(`/rest/v1/students?select=id&class_id=eq.${grape.id}&name=eq.${encodeURIComponent('한예린')}`);
if (!stu) throw new Error('한예린 학생이 없음');
await api(`/rest/v1/students?id=eq.${stu.id}`, { method: 'PATCH', body: { consent_status: 'agreed' } });
// PIN은 원장 권한 함수로만 정할 수 있음 → 체험 원장으로 로그인해서 정함
const tok = await api('/auth/v1/token?grant_type=password', { method: 'POST',
  headers: { apikey: PUB, 'Content-Type': 'application/json' }, body: { email: ADMIN, password } });
await api('/rest/v1/rpc/set_student_pin', { method: 'POST',
  headers: { apikey: PUB, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
  body: { p_student_id: stu.id, p_pin: '1234' } });

writeFileSync(new URL('../.env.demo', import.meta.url), [
  '# 체험용 계정 (가짜 데이터). 저장소에 올리지 않음.',
  `DEMO_ADMIN_EMAIL=${ADMIN}`, `DEMO_TEACHER_EMAIL=${TEACHER}`, `DEMO_PASSWORD=${password}`,
  `DEMO_STUDENT=초4 Grape(반 코드 DEMO01) 한예린, PIN 1234`, '',
].join('\n'), { mode: 0o600 });
chmodSync(new URL('../.env.demo', import.meta.url), 0o600); // 비밀번호 파일은 나만 읽게
console.log('체험 계정 준비 완료 → .env.demo');
